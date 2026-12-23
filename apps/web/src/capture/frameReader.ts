// Worker 안에서 장면을 읽는 순서. 화소를 꺼내는 방법만 밖에서 받아 브라우저 없이 시험한다.
// 장면은 최신 한 장만 들고 있다가 읽는 즉시 버린다. 밖으로는 읽은 값만 내보낸다.
import { isBlackFrame, locatePanel, readBoard } from '@scoreboard/vision'
import type { FrameImage, Region, ScreenProfile } from '@scoreboard/vision'
import type { FromWorker, ReadTarget, ScreenReading } from './protocol.ts'

type Size = ScreenReading['sourceSize']

export interface PixelBox {
  x: number
  y: number
  width: number
  height: number
}

export interface FrameReaderOptions<Picture> {
  profiles: readonly ScreenProfile[]
  sizeOf(picture: Picture): Size
  /** 장면의 box 부분을 가로 width 화소로 꺼낸다. */
  pixelsOf(picture: Picture, box: PixelBox, width: number): FrameImage
  post(message: FromWorker): void
  /** 이미 도착한 요청을 모두 받은 뒤에 부른다. */
  defer(callback: () => void): void
  now(): number
}

/** 화면이 이만큼 그대로면 가려졌거나 멈춘 것이다. 라이브 화면은 계속 움직인다. */
const STALLED_MS = 30_000
/** 검은 화면인지는 줄여서 봐도 알 수 있다. */
const BLACK_CHECK_WIDTH = 640
/** 칸의 가장자리를 섞어 읽을 때 쓰는 여유 화소 */
const MARGIN = 2

/** 영역을 포함하는 정수 화소 상자와, 그 상자 안에서의 영역 위치 */
export function cutOut(region: Region, { width, height }: Size): { box: PixelBox; inside: Region } {
  const span = (start: number, length: number, size: number) => {
    const from = Math.min(size - 1, Math.max(0, Math.floor(start * size) - MARGIN))
    const to = Math.max(from + 1, Math.min(size, Math.ceil((start + length) * size) + MARGIN))
    return { from, length: to - from }
  }
  const across = span(region.x, region.width, width)
  const down = span(region.y, region.height, height)
  return {
    box: { x: across.from, y: down.from, width: across.length, height: down.length },
    inside: {
      x: (region.x * width - across.from) / across.length,
      y: (region.y * height - down.from) / down.length,
      width: (region.width * width) / across.length,
      height: (region.height * height) / down.length,
    },
  }
}

export function createFrameReader<Picture extends { close(): void }>(options: FrameReaderOptions<Picture>) {
  const { profiles, sizeOf, pixelsOf, post, defer, now } = options
  let target: ReadTarget = { profileId: '', region: null, keepsFrame: true, turn: 0 }
  let latest: Picture | null = null
  let isRead = false
  /** 지금 영역으로 아직 읽지 못해 다음 장면을 기다리지 않고 읽는다. */
  let isDue = true
  let last: ScreenReading | null = null
  let arrivedAt = 0
  let muted = false
  let searches: Array<{ id: number; profileId: string; near?: Region }> = []

  const profileOf = (id: string) => profiles.find((profile) => profile.id === id)
  const wholeOf = (size: Size): PixelBox => ({ x: 0, y: 0, ...size })

  function drop() {
    latest?.close()
    latest = null
  }

  function read(picture: Picture) {
    const { profileId, region, keepsFrame, turn } = target
    const sourceSize = sizeOf(picture)
    const profile = profileOf(profileId)
    let board: ScreenReading['board'] = null
    if (region && profile) {
      const { box, inside } = cutOut(region, sourceSize)
      board = readBoard(pixelsOf(picture, box, box.width), inside, profile)
    }
    const isBlack = keepsFrame && isBlackFrame(pixelsOf(picture, wholeOf(sourceSize), Math.min(sourceSize.width, BLACK_CHECK_WIDTH)))
    last = { sourceSize, isBlack, board, turn }
    isRead = true
    isDue = false
    if (!keepsFrame) drop()
    post({ type: 'reading', reading: last })
  }

  function search(picture: Picture) {
    for (const { id, profileId, near } of searches.splice(0)) {
      const size = sizeOf(picture)
      const profile = profileOf(profileId)
      post({ type: 'located', id, region: profile ? locatePanel(pixelsOf(picture, wholeOf(size), size.width), profile, near) : null })
    }
  }

  return {
    take(picture: Picture) {
      drop()
      latest = picture
      isRead = false
      arrivedAt = now()
      search(picture)
      if (isDue) read(picture)
    },

    /** 0.5초마다 부른다. 새 장면이 없으면 마지막에 읽은 값을 다시 알린다. */
    tick() {
      if (latest && !isRead) return read(latest)
      if (!last) return
      const isStopped = !target.keepsFrame && (muted || now() - arrivedAt >= STALLED_MS)
      post({ type: 'reading', reading: isStopped ? { ...last, board: null } : last })
    },

    aim(next: ReadTarget) {
      target = next
      isDue = true
      // 새 장면이 오지 않더라도 계속 알려서 멈춘 것을 알 수 있게 한다.
      last = last && { ...last, board: null, turn: next.turn }
      defer(() => {
        if (latest && isDue) read(latest)
      })
    },

    locate(id: number, profileId: string, near?: Region) {
      searches.push({ id, profileId, near })
      if (latest) search(latest)
    },

    mute(value: boolean) {
      muted = value
    },

    stop() {
      drop()
      searches = []
    },
  }
}
