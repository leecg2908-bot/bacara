import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromWorker, ToWorker } from './protocol.ts'
import { openBrowserScreen } from './screenReader.ts'

class FakeTrack extends EventTarget {
  muted = false
  stop = vi.fn()
}

class FakeWorker {
  static made: FakeWorker[] = []
  onmessage: ((event: { data: FromWorker }) => void) | null = null
  onerror: (() => void) | null = null
  posted: ToWorker[] = []
  terminate = vi.fn()
  constructor() {
    FakeWorker.made.push(this)
  }
  postMessage(message: ToWorker) {
    this.posted.push(message)
  }
  send = (data: FromWorker) => this.onmessage?.({ data })
}

let track: FakeTrack
let getDisplayMedia: ReturnType<typeof vi.fn>
const readable = {}

beforeEach(() => {
  track = new FakeTrack()
  FakeWorker.made = []
  getDisplayMedia = vi.fn(async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }))
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } })
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('MediaStreamTrackProcessor', class { readable = readable })
})
afterEach(() => vi.unstubAllGlobals())

async function open() {
  const events = { onReading: vi.fn(), onEnd: vi.fn() }
  const reader = await openBrowserScreen(events)
  return { events, reader, worker: FakeWorker.made[0]! }
}
const isReleased = (worker: FakeWorker) => [track.stop.mock.calls.length, worker.terminate.mock.calls.length]
const reading = { sourceSize: { width: 10, height: 10 }, isBlack: false, isCovered: false, board: null, turn: 1 }

describe('브라우저 화면 공유', () => {
  it('소리 없이 화면만 받아 Worker로 넘기고 읽은 값을 전한다', async () => {
    const setFocusBehavior = vi.fn()
    vi.stubGlobal('CaptureController', class { setFocusBehavior = setFocusBehavior })
    const { events, reader, worker } = await open()
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ video: true, audio: false }))
    // 고른 창으로 넘어가지 않고 앱에 남아 영역을 맞춘다.
    expect(setFocusBehavior).toHaveBeenCalledWith('no-focus-change')
    expect(worker.posted).toEqual([{ type: 'stream', readable }])
    const target = { profileId: 'a', region: null, keepsFrame: true, turn: 1 }
    reader.read(target)
    expect(worker.posted.at(-1)).toEqual({ type: 'read', target })
    worker.send({ type: 'reading', reading })
    expect(events.onReading).toHaveBeenCalledExactlyOnceWith(reading)
  })

  it('멈추면 트랙과 Worker를 놓고 그 뒤의 소식은 무시한다', async () => {
    const { events, reader, worker } = await open()
    const searching = reader.locate('a')
    reader.stop()
    reader.stop()
    expect(isReleased(worker)).toEqual([1, 1])
    expect(await searching).toBeNull()
    expect(await reader.locate('a')).toBeNull()
    worker.send({ type: 'reading', reading })
    track.dispatchEvent(new Event('ended'))
    expect(events.onReading).not.toHaveBeenCalled()
    expect(events.onEnd).not.toHaveBeenCalled()
  })

  it.each([
    ['사용자가 공유를 끝내면', () => track.dispatchEvent(new Event('ended')), 'user'],
    ['영상이 끝나면', (worker: FakeWorker) => worker.send({ type: 'ended' }), 'user'],
    ['읽다가 실패하면', (worker: FakeWorker) => worker.send({ type: 'error' }), 'error'],
    ['Worker를 불러오지 못하면', (worker: FakeWorker) => worker.onerror?.(), 'error'],
  ])('%s 한 번만 알리고 모두 놓는다', async (_, finish, reason) => {
    const { events, worker } = await open()
    finish(worker)
    finish(worker)
    expect(events.onEnd).toHaveBeenCalledExactlyOnceWith(reason)
    expect(isReleased(worker)).toEqual([1, 1])
  })

  it('찾은 로드 판을 요청한 쪽에 돌려준다', async () => {
    const { reader, worker } = await open()
    const region = { x: 0, y: 0, width: 1, height: 1 }
    const found = { region, sourceSize: { width: 1600, height: 900 } }
    const [first, second] = [reader.locate('a'), reader.locate('a', region)]
    const ids = worker.posted.flatMap((message) => (message.type === 'locate' ? [message.id] : []))
    worker.send({ type: 'located', id: ids[1]!, found })
    worker.send({ type: 'located', id: ids[0]!, found: null })
    expect(await Promise.all([first, second])).toEqual([null, found])
  })

  it('영상이 멈추고 다시 오는 것을 Worker에 알린다', async () => {
    const { worker } = await open()
    track.dispatchEvent(new Event('mute'))
    track.dispatchEvent(new Event('unmute'))
    expect(worker.posted.slice(1)).toEqual([{ type: 'muted', muted: true }, { type: 'muted', muted: false }])
  })

  it('준비하다 실패하면 받은 화면을 바로 놓는다', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw new Error('blocked') } })
    await expect(openBrowserScreen({ onReading: vi.fn(), onEnd: vi.fn() })).rejects.toThrow('blocked')
    expect(track.stop).toHaveBeenCalledOnce()
  })
})

describe('영상을 바로 넘길 수 없는 브라우저', () => {
  function stubVideo() {
    const video = { videoWidth: 0, muted: false, srcObject: null as unknown, play: vi.fn(async () => {}) }
    vi.stubGlobal('document', { createElement: () => video })
    vi.stubGlobal('MediaStreamTrackProcessor', undefined)
    const bitmap = { close: vi.fn() }
    const createImageBitmap = vi.fn(async () => bitmap)
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    return { video, bitmap, createImageBitmap }
  }

  it('Worker가 달라고 할 때마다 한 장씩 꺼내 넘긴다', async () => {
    const { video, bitmap, createImageBitmap } = stubVideo()
    const { worker, reader } = await open()
    expect(worker.posted).toEqual([{ type: 'pictures' }])
    worker.send({ type: 'grab' })
    expect(createImageBitmap).not.toHaveBeenCalled()
    video.videoWidth = 100
    // 앞 장을 꺼내는 중이면 건너뛴다.
    worker.send({ type: 'grab' })
    worker.send({ type: 'grab' })
    await vi.waitFor(() => expect(worker.posted.slice(1)).toEqual([{ type: 'bitmap', bitmap }]))
    expect(createImageBitmap).toHaveBeenCalledOnce()
    // 영상이 멈춘 동안에는 옛 장면을 새 장면으로 넘기지 않는다.
    track.muted = true
    worker.send({ type: 'grab' })
    expect(createImageBitmap).toHaveBeenCalledOnce()
    reader.stop()
    expect(video.srcObject).toBeNull()
  })

  it('꺼내는 사이에 멈추면 그 장면을 버린다', async () => {
    const { video, bitmap } = stubVideo()
    const { worker, reader } = await open()
    video.videoWidth = 100
    worker.send({ type: 'grab' })
    reader.stop()
    await vi.waitFor(() => expect(bitmap.close).toHaveBeenCalledOnce())
    expect(worker.posted).toHaveLength(1)
  })
})
