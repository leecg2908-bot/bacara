import { SCREEN_PROFILES, readBoard } from '@scoreboard/vision'
import type { FrameImage, Region } from '@scoreboard/vision'
import { describe, expect, it } from 'vitest'
import { drawPanel, placeInScreen, roundsOf } from '@scoreboard/vision/testing'
import { createFrameReader, cutOut } from './frameReader.ts'
import type { PixelBox } from './frameReader.ts'
import type { FromWorker, ReadTarget } from './protocol.ts'

const profile = SCREEN_PROFILES[0]!
const SCREEN = { width: 900, height: 600 }
const PLACE = { x: 140, y: 333 }

/** 창 크기와 위치를 정해 로드 판이 보이는 화면을 그린다. */
const draw = (code: string, place = PLACE) => placeInScreen(drawPanel(roundsOf(code), profile), SCREEN, place)
const black = (): FrameImage => ({ ...SCREEN, data: new Uint8ClampedArray(SCREEN.width * SCREEN.height * 4) })

/** 브라우저의 VideoFrame이나 안드로이드 앱이 건네는 장면 대신 쓴다. */
interface Picture {
  frame: FrameImage
  /** 안드로이드에서 화면의 일부만 받았을 때 그 자리 */
  area?: PixelBox
  cover?: PixelBox
  /** 화면이 멈춰도 같은 장면을 계속 보내는 브라우저에서 꺼낸 것 */
  isGrabbed?: boolean
  closed: boolean
  close(): void
}

/** 캔버스에 그려 꺼내는 것과 같은 일을 한다. */
function pixelsOf({ frame, closed }: Picture, box: { x: number; y: number; width: number; height: number }, width: number): FrameImage {
  if (closed) throw new Error('이미 버린 장면입니다.')
  const scale = box.width / width
  const height = Math.max(1, Math.round(box.height / scale))
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = ((box.y + Math.floor(y * scale)) * frame.width + box.x + Math.floor(x * scale)) * 4
      data.set(frame.data.subarray(from, from + 4), (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

function setup() {
  const sent: FromWorker[] = []
  const pictures: Picture[] = []
  const waiting: Array<() => void> = []
  let time = 0
  const reader = createFrameReader<Picture>({
    profiles: SCREEN_PROFILES,
    sizeOf: ({ frame }) => ({ width: frame.width, height: frame.height }),
    areaOf: ({ area }) => area ?? null,
    coverOf: ({ cover }) => cover ?? null,
    mayRepeat: ({ isGrabbed }) => isGrabbed ?? false,
    pixelsOf,
    post: (message) => sent.push(message),
    defer: (callback) => waiting.push(callback),
    now: () => time,
  })
  const flush = () => {
    for (const callback of waiting.splice(0)) callback()
  }
  let turn = 0
  return {
    reader, sent, pictures, flush,
    readings: () => sent.flatMap((message) => (message.type === 'reading' ? [message.reading] : [])),
    located: () => sent.flatMap((message) => (message.type === 'located' ? [message] : [])),
    take(frame: FrameImage, parts: Pick<Picture, 'area' | 'cover' | 'isGrabbed'> = {}) {
      const picture: Picture = { frame, ...parts, closed: false, close: () => void (picture.closed = true) }
      pictures.push(picture)
      reader.take(picture)
      return picture
    },
    aim(patch: Partial<ReadTarget> = {}) {
      turn += 1
      reader.aim({ profileId: profile.id, region: null, keepsFrame: true, turn, ...patch })
      return turn
    },
    pass(ms: number) {
      for (let left = ms; left > 0; left -= 500) {
        time += 500
        reader.tick()
      }
    },
  }
}

describe('영역만 잘라 읽기', () => {
  it('화면 전체에서 읽은 것과 같다', () => {
    const { frame, region } = draw('BPPPBpPPPPPBPPTBBPBPbBBPB')
    const { box, inside } = cutOut(region, SCREEN)
    expect([box.x, box.y, box.width, box.height].every(Number.isInteger)).toBe(true)
    expect(box.width * box.height).toBeLessThan(SCREEN.width * SCREEN.height * 0.3)
    const part = pixelsOf({ frame, closed: false, close: () => {} }, box, box.width)
    const simplify = (board: ReturnType<typeof readBoard>) => JSON.parse(JSON.stringify(board, (_, value: unknown) => (typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value))) as unknown
    expect(simplify(readBoard(part, inside, profile))).toEqual(simplify(readBoard(frame, region, profile)))
  })

  it('영역이 화면 끝에 닿거나 아주 작아도 화면 안의 한 화소 이상을 자른다', () => {
    for (const region of [{ x: 0, y: 0, width: 1, height: 1 }, { x: 0.999, y: 0.999, width: 0.001, height: 0.001 }, { x: 1, y: 1, width: 0, height: 0 }]) {
      const { box } = cutOut(region, SCREEN)
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(1)
      expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(0)
      expect([box.x + box.width <= SCREEN.width, box.y + box.height <= SCREEN.height]).toEqual([true, true])
    }
  })
})

describe('영역을 맞추는 동안', () => {
  it('첫 장면은 바로 알리고, 그 뒤에는 0.5초마다 최신 장면만 읽는다', () => {
    const { aim, take, pass, readings, pictures } = setup()
    const { frame, region } = draw('BP')
    aim({ region })
    take(frame)
    expect(readings()).toMatchObject([{ sourceSize: SCREEN, isBlack: false, board: { counts: { total: 2 } }, turn: 1 }])
    take(draw('BPP').frame)
    take(draw('BPPB').frame)
    expect(readings()).toHaveLength(1)
    // 처리하지 못한 앞 장면은 쌓아 두지 않고 버린다.
    expect(pictures.map((picture) => picture.closed)).toEqual([true, true, false])
    pass(500)
    expect(readings().map((reading) => reading.board?.counts?.total)).toEqual([2, 4])
  })

  it('영역이 없으면 화면 크기와 검은 화면인지만 알린다', () => {
    const { aim, take, readings } = setup()
    aim()
    take(black())
    expect(readings()).toEqual([{ sourceSize: SCREEN, isBlack: true, isCovered: false, board: null, turn: 1 }])
  })

  it('영역이 바뀌면 새 장면이 없어도 다시 읽는다. 끄는 동안 밀린 요청은 마지막 것만 읽는다', () => {
    const { aim, take, flush, readings } = setup()
    const { frame, region } = draw('BPPB')
    aim()
    take(frame)
    aim({ region: { ...region, x: 0 } })
    aim({ region: { ...region, x: 0.05 } })
    aim({ region })
    flush()
    expect(readings().map((reading) => [reading.turn, reading.board?.counts?.total])).toEqual([[1, undefined], [4, 4]])
  })

  it('화면이 멈춰 있어도 같은 값을 다시 알린다', () => {
    const { aim, take, pass, readings } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region })
    take(frame)
    pass(60_000)
    expect(readings()).toHaveLength(121)
    expect(readings().at(-1)).toEqual(readings()[0])
  })

  it('화면에서 로드 판을 찾는다', () => {
    const { aim, take, reader, located } = setup()
    const { frame, region } = draw('BPPB')
    aim()
    // 장면이 오기 전에 부르면 첫 장면에서 찾는다.
    reader.locate(1, profile.id)
    expect(located()).toEqual([])
    take(frame)
    reader.locate(2, profile.id, region)
    reader.locate(3, '없는 프로필')
    const edges = (found: Region | null | undefined) => [found?.x, found?.y, found?.width, found?.height].map((value) => Math.round((value ?? 0) * 200) / 200)
    expect(located().map(({ id, found }) => [id, found && edges(found.region)])).toEqual([[1, edges(region)], [2, edges(region)], [3, null]])
  })
})

describe('자동 기록 중', () => {
  function tracking() {
    const world = setup()
    const { frame, region } = draw('BPPB')
    world.aim({ region, keepsFrame: false })
    world.take(frame)
    return { ...world, region }
  }

  it('읽은 장면을 바로 버리고 읽은 값만 보낸다', () => {
    const { pictures, take, pass, sent } = tracking()
    expect(pictures[0]?.closed).toBe(true)
    take(draw('BPPBP').frame)
    expect(pictures[1]?.closed).toBe(false)
    pass(500)
    expect(pictures[1]?.closed).toBe(true)
    // 화소가 담긴 값은 하나도 없다.
    const findBytes = (value: unknown): boolean =>
      ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof value === 'object' && value !== null && Object.values(value).some(findBytes))
    expect(sent.some(findBytes)).toBe(false)
    expect(new Set(sent.map((message) => message.type))).toEqual(new Set(['reading']))
  })

  it('맞추기를 끝내면 들고 있던 장면도 버린다', () => {
    const { aim, take, flush, readings } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region })
    const picture = take(frame)
    aim({ region, keepsFrame: false })
    flush()
    expect(picture.closed).toBe(true)
    expect(readings().at(-1)).toMatchObject({ turn: 2, board: { counts: { total: 4 } } })
  })

  it('화면이 잠깐 멈추면 같은 값을, 30초 넘게 멈추면 읽지 못했다고 알린다', () => {
    const { pass, readings, take } = tracking()
    pass(29_000)
    expect(readings().at(-1)?.board?.counts?.total).toBe(4)
    pass(1500)
    expect(readings().at(-1)?.board).toBeNull()
    take(draw('BPPBP').frame)
    pass(500)
    expect(readings().at(-1)?.board?.counts?.total).toBe(5)
  })

  it('멈춘 화면의 같은 장면을 계속 보내는 브라우저에서도 30초 넘게 그대로면 읽지 못했다고 알린다', () => {
    const { pass, readings, take } = tracking()
    const { frame } = draw('BPPB')
    const watch = (seconds: number, next = frame) => {
      take(next, { isGrabbed: true })
      pass(seconds * 1000)
    }
    watch(15)
    watch(14)
    expect(readings().at(-1)?.board?.counts?.total).toBe(4)
    watch(1.5)
    expect(readings().at(-1)?.board).toBeNull()
    // 한 화소만 바뀌어도 살아 있는 화면이다.
    const alive = { ...frame, data: new Uint8ClampedArray(frame.data) }
    alive.data[0] = (alive.data[0] ?? 0) ^ 1
    watch(0.5, alive)
    expect(readings().at(-1)?.board?.counts?.total).toBe(4)
  })

  it('브라우저가 영상을 보내지 않는 동안에는 읽지 못했다고 알린다', () => {
    const { reader, pass, readings } = tracking()
    reader.mute(true)
    pass(1000)
    expect(readings().at(-1)?.board).toBeNull()
    reader.mute(false)
    pass(500)
    expect(readings().at(-1)?.board?.counts?.total).toBe(4)
  })

  it('찾은 장면의 크기를 함께 알린다', () => {
    const { reader, take, located } = tracking()
    reader.locate(7, profile.id)
    const turned = { width: 800, height: 1000 }
    take(placeInScreen(drawPanel(roundsOf('BPPB'), profile), turned, { x: 20, y: 500 }).frame)
    expect(located()).toMatchObject([{ found: { sourceSize: turned } }])
  })

  it('로드 판을 다시 찾을 때는 다음 장면에서 찾고 그 장면도 버린다', () => {
    const { reader, take, pass, located, pictures, aim, readings } = tracking()
    reader.locate(7, profile.id)
    const moved = draw('BPPB', { x: 20, y: 20 })
    take(moved.frame)
    expect(located()).toMatchObject([{ id: 7, found: { region: { x: expect.closeTo(moved.region.x, 2), y: expect.closeTo(moved.region.y, 2) } } }])
    pass(500)
    expect(pictures.every((picture) => picture.closed)).toBe(true)
    // 영역을 바꾼 뒤 새 장면이 오지 않아도 계속 알려서 멈춘 것을 알 수 있다.
    const turn = aim({ region: moved.region, keepsFrame: false })
    pass(500)
    expect(readings().at(-1)).toMatchObject({ turn, board: null })
    take(moved.frame)
    expect(readings().at(-1)).toMatchObject({ turn, board: { counts: { total: 4 } } })
  })

  it('끝나면 남은 장면을 버린다', () => {
    const { reader, take } = tracking()
    const picture = take(draw('BP').frame)
    reader.stop()
    expect(picture.closed).toBe(true)
  })
})

describe('안드로이드에서 우리 앱과 창이 찍힌 장면', () => {
  const whole = { x: 0, y: 0, ...SCREEN }
  /** 창을 로드 판 위에 겹쳐 그린다. */
  const paint = (frame: FrameImage, box: PixelBox, value: number): FrameImage => {
    const data = new Uint8ClampedArray(frame.data)
    for (let y = box.y; y < box.y + box.height; y += 1) data.fill(value, (y * frame.width + box.x) * 4, (y * frame.width + box.x + box.width) * 4)
    return { ...frame, data }
  }

  it('창이 로드 판을 가리면 읽지 않고, 비켜나면 다시 읽는다', () => {
    const { aim, take, pass, readings } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region, keepsFrame: false })
    const cover = { x: PLACE.x + 20, y: PLACE.y + 20, width: 100, height: 80 }
    take(paint(frame, cover, 40), { cover })
    expect(readings()).toMatchObject([{ isCovered: true, board: null }])
    take(frame, { cover: { x: 0, y: 0, width: 100, height: 100 } })
    pass(500)
    expect(readings().at(-1)).toMatchObject({ isCovered: false, board: { counts: { total: 4 } } })
  })

  it('자동 기록 중에 앱을 보면 앱이 찍힌 장면을 읽지 않는다', () => {
    const { aim, take, pass, readings, pictures } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region, keepsFrame: false })
    take(frame)
    // 앱의 화면에 우연히 로드 판과 같은 그림이 있어도 읽지 않는다.
    take(draw('BPPBB').frame, { cover: whole })
    pass(1000)
    // 앱의 방향은 라이브 앱과 다를 수 있어 앱만 찍힌 장면의 크기는 알리지 않는다.
    expect(readings().map((reading) => [reading.isCovered, reading.board?.counts?.total, reading.sourceSize])).toEqual([[false, 4, SCREEN], [true, undefined, null], [true, undefined, null]])
    expect(pictures.every((picture) => picture.closed)).toBe(true)
  })

  it('영역을 맞출 때 앱을 보면 그 앞의 라이브 화면을 계속 보여 준다', () => {
    const { aim, take, pass, reader, readings, pictures } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region })
    take(black(), { cover: whole })
    pass(500)
    // 라이브 화면을 아직 한 번도 받지 못했다.
    expect(reader.shown()).toBeNull()
    expect(readings()).toEqual([{ sourceSize: null, isBlack: false, isCovered: true, board: null, turn: 1 }])
    take(frame)
    take(black(), { cover: whole })
    pass(500)
    expect(readings().at(-1)).toMatchObject({ isCovered: false, isBlack: false, board: { counts: { total: 4 } } })
    expect(reader.shown()).toBe(pictures[1])
    expect(pictures[1]?.closed).toBe(false)
  })

  it('캡처를 막은 앱은 우리 창과 상태 표시줄이 찍혀도 검은 화면으로 본다', () => {
    const { aim, take, readings } = setup()
    aim()
    const cover = { x: 300, y: 250, width: 320, height: 240 }
    const barred = paint(paint(black(), { x: 0, y: 0, width: SCREEN.width, height: 40 }, 200), cover, 90)
    take(barred, { cover })
    expect(readings()).toMatchObject([{ isBlack: true }])
    take(paint(barred, { x: 200, y: 520, width: 300, height: 4 }, 200), { cover })
    aim()
    take(paint(barred, { x: 200, y: 200, width: 300, height: 20 }, 200), { cover })
    expect(readings().at(-1)).toMatchObject({ isBlack: false })
  })

  it('자동 기록 중에는 읽을 부분만 받고, 맞추거나 찾을 때는 전체를 받는다', () => {
    const { aim, reader, take, located } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region })
    expect(reader.wanted()).toBeNull()
    aim({ region, keepsFrame: false })
    const wanted = reader.wanted()!
    for (const size of [SCREEN, { width: 600, height: 900 }, { width: 2400, height: 1080 }]) {
      const { box } = cutOut(region, size)
      expect(wanted.x * size.width).toBeLessThanOrEqual(box.x)
      expect((wanted.x + wanted.width) * size.width).toBeGreaterThanOrEqual(box.x + box.width)
      expect(wanted.y * size.height).toBeLessThanOrEqual(box.y)
      expect((wanted.y + wanted.height) * size.height).toBeGreaterThanOrEqual(box.y + box.height)
    }
    reader.locate(1, profile.id)
    expect(reader.wanted()).toBeNull()
    // 부분만 담긴 장면에서는 찾지 않고 기다린다.
    take(frame, { area: { x: 100, y: 300, width: 300, height: 300 } })
    expect(located()).toEqual([])
    take(frame)
    expect(located()).toMatchObject([{ id: 1, found: expect.anything() }])
  })

  it('영역을 옮기기 전에 달라고 한 부분만 담긴 장면은 읽지 않고 다음 장면을 기다린다', () => {
    const { aim, take, pass, readings } = setup()
    const { frame, region } = draw('BPPB')
    aim({ region, keepsFrame: false })
    take(frame, { area: { x: 0, y: 0, width: 200, height: 200 } })
    pass(500)
    expect(readings()).toEqual([])
    take(frame, { area: cutOut(region, SCREEN).box })
    expect(readings()).toMatchObject([{ board: { counts: { total: 4 } } }])
  })
})
