// Worker 안에서 장면을 읽는 순서. 화소를 꺼내는 방법만 밖에서 받아 브라우저 없이 시험한다.
// 장면은 최신 한 장만 들고 있다가 읽는 즉시 버린다. 밖으로는 읽은 값만 내보낸다.
import { isBlackFrame, locatePanel, readBoard } from '@scoreboard/vision'
import type { FrameImage, Region, ScreenProfile } from '@scoreboard/vision'
import type { FromWorker, ReadTarget, ScreenReading } from './protocol.ts'

type Size = NonNullable<ScreenReading['sourceSize']>

export interface PixelBox {
  x: number
  y: number
  width: number
  height: number
}

export interface FrameReaderOptions<Picture> {
  profiles: readonly ScreenProfile[]
  /** 화면 전체의 크기 */
  sizeOf(picture: Picture): Size
  /** 장면에 담긴 부분. 화면 전체를 담았으면 null */
  areaOf?(picture: Picture): PixelBox | null
  /** 우리 앱이나 떠 있는 창이 가린 자리. 안드로이드 앱에만 있다. */
  coverOf?(picture: Picture): PixelBox | null
  /** 화면이 멈춰도 같은 장면을 다시 보내는 방식인지 */
  mayRepeat?(picture: Picture): boolean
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
/** 화면의 일부만 받을 때 영역 둘레에 더 받는 비율. 화면 크기가 바뀌어도 MARGIN보다 넓다. */
const SLACK = 0.01
/** 앱의 화면을 받을 때 상태 표시줄과 탐색 막대가 들어갈 수 있는 가장자리의 비율 */
const SYSTEM_BARS = 0.12

const contains = (outer: PixelBox, inner: PixelBox) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height
const overlaps = (a: PixelBox, b: PixelBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** 장면을 남겨 두지 않고 앞 장면과 같은지 알아보는 값. 한 화소만 달라도 값이 달라진다(FNV-1a). */
function sumOf({ data }: FrameImage): number {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)
  let sum = 0
  for (let index = 0; index < pixels.length; index += 1) sum = Math.imul(sum ^ (pixels[index] ?? 0), 16777619)
  return sum
}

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
  let lastSum: number | null = null
  let muted = false
  let searches: Array<{ id: number; profileId: string; near?: Region }> = []

  const profileOf = (id: string) => profiles.find((profile) => profile.id === id)
  const wholeOf = (size: Size): PixelBox => ({ x: 0, y: 0, ...size })
  const isWhole = (box: PixelBox, picture: Picture) => contains(box, wholeOf(sizeOf(picture)))
  const areaOf = (picture: Picture) => options.areaOf?.(picture) ?? wholeOf(sizeOf(picture))
  const coverOf = (picture: Picture) => options.coverOf?.(picture) ?? null

  function drop() {
    latest?.close()
    latest = null
  }

  /** 캡처를 막은 화면인지. 우리 창과 시스템의 막대는 막은 화면 위에도 그대로 찍히므로 빼고 본다. */
  function looksBlack(picture: Picture, { width, height }: Size, cover: PixelBox | null) {
    const edge = cover ? SYSTEM_BARS : 0
    const box = { x: Math.floor(width * edge), y: Math.floor(height * edge), width: Math.ceil(width * (1 - 2 * edge)), height: Math.ceil(height * (1 - 2 * edge)) }
    const frame = pixelsOf(picture, box, Math.min(box.width, BLACK_CHECK_WIDTH))
    if (cover) {
      const scale = frame.width / box.width
      const start = (at: number) => Math.max(0, Math.floor(at * scale))
      const end = (at: number, size: number) => Math.min(size, Math.max(0, Math.ceil(at * scale)))
      const from = start(cover.x - box.x)
      const to = end(cover.x + cover.width - box.x, frame.width)
      const bottom = end(cover.y + cover.height - box.y, frame.height)
      for (let row = start(cover.y - box.y); row < bottom && from < to; row += 1) frame.data.fill(0, (row * frame.width + from) * 4, (row * frame.width + to) * 4)
    }
    return isBlackFrame(frame)
  }

  /** 읽어서 알렸으면 true. 영역을 옮기기 전에 달라고 한 부분만 있으면 다음 장면을 기다린다. */
  function read(picture: Picture): boolean {
    const { profileId, region, keepsFrame, turn } = target
    const sourceSize = sizeOf(picture)
    const profile = profileOf(profileId)
    const cut = region && profile ? { ...cutOut(region, sourceSize), profile } : null
    if (!contains(areaOf(picture), keepsFrame || !cut ? wholeOf(sourceSize) : cut.box)) return false
    const cover = coverOf(picture)
    const isCovered = cut !== null && cover !== null && overlaps(cover, cut.box)
    const board = cut && !isCovered ? readBoard(pixelsOf(picture, cut.box, cut.box.width), cut.inside, cut.profile) : null
    const isBlack = keepsFrame && looksBlack(picture, sourceSize, cover)
    last = { sourceSize, isBlack, board, isCovered, turn }
    isRead = true
    isDue = false
    if (!keepsFrame) drop()
    post({ type: 'reading', reading: last })
    return true
  }

  function search(picture: Picture) {
    if (!isWhole(areaOf(picture), picture)) return
    for (const { id, profileId, near } of searches.splice(0)) {
      const sourceSize = sizeOf(picture)
      const profile = profileOf(profileId)
      const region = profile ? locatePanel(pixelsOf(picture, wholeOf(sourceSize), sourceSize.width), profile, near) : null
      post({ type: 'located', id, found: region && { region, sourceSize } })
    }
  }

  /** 앞 장면과 화소가 모두 같은지 */
  function isRepeated(picture: Picture): boolean {
    if (!options.mayRepeat?.(picture)) return false
    const size = sizeOf(picture)
    const before = lastSum
    lastSum = sumOf(pixelsOf(picture, wholeOf(size), size.width))
    return lastSum === before
  }

  return {
    take(picture: Picture) {
      if (!isRepeated(picture)) arrivedAt = now()
      // 자동 기록 중에 화면이 멈췄으면 새 장면이 오지 않은 것과 같다.
      else if (!isDue && !target.keepsFrame && searches.length === 0) return picture.close()
      const cover = coverOf(picture)
      if (cover && isWhole(cover, picture)) {
        // 앱을 보는 동안에는 앱만 찍힌다. 영역을 맞출 때는 그 앞에 받은 라이브 화면을 계속 쓴다.
        picture.close()
        if (latest && target.keepsFrame) return
        drop()
        isDue = true
        last = { sourceSize: null, isBlack: false, board: null, isCovered: true, turn: target.turn }
        return
      }
      drop()
      latest = picture
      isRead = false
      search(picture)
      if (isDue) read(picture)
    },

    /** 0.5초마다 부른다. 새 장면이 없으면 마지막에 읽은 값을 다시 알린다. */
    tick() {
      if (latest && !isRead && read(latest)) return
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

    /** 다음 장면에서 받을 부분. 화면 전체가 필요하면 null */
    wanted(): Region | null {
      const { region, keepsFrame } = target
      if (!region || keepsFrame || searches.length > 0) return null
      return { x: region.x - SLACK, y: region.y - SLACK, width: region.width + 2 * SLACK, height: region.height + 2 * SLACK }
    },

    /** 영역을 맞추는 동안 보여 줄 장면 */
    shown: () => (target.keepsFrame && latest && isWhole(areaOf(latest), latest) ? latest : null),

    mute(value: boolean) {
      muted = value
    },

    stop() {
      drop()
      searches = []
    },
  }
}
