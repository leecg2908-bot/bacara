import { getEventListeners } from 'node:events'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCaptureSession } from '../capture/captureSession.ts'
import type { FromWorker, ToWorker } from '../capture/protocol.ts'
import { features } from '../features.ts'
import type { CalibrationStore, SettingsStore } from '../state/types.ts'
import { createValue } from '../state/value.ts'
import { createApiClient } from '../sync/apiClient.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { createAndroidApp, type NativeBridge } from './androidApp.ts'

const initialAccount = features.account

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
}

const preview = {} as MediaStream
const target = {} as OffscreenCanvas
const settings = { getSnapshot: () => ({ locale: 'en' }) } as SettingsStore

beforeEach(() => {
  FakeWorker.made = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('document', { createElement: () => ({ captureStream: () => preview, transferControlToOffscreen: () => target }) })
})
afterEach(() => {
  features.account = initialAccount
  vi.unstubAllGlobals()
})

/** 앱 대신 답한다. 거절할 이유를 주면 그 이유로 거절한다. */
async function setup(answers: Record<string, unknown> = {}) {
  const calls: Array<[method: string, options: unknown]> = []
  const listeners: Record<string, (value: never) => void> = {}
  const bridge = {
    async nativePromise(_: string, method: string, options: object) {
      calls.push([method, options])
      const answer = answers[method] ?? { status: { isFloating: false, canOverlay: false, name: 'Baccarat Scoreboard' }, start: { id: 7 } }[method]
      if (answer instanceof Error) throw answer
      return answer
    },
    addListener: (_: string, event: string, listener: (value: never) => void) => void (listeners[event] = listener),
  } as NativeBridge
  const app = await createAndroidApp(bridge, settings)
  calls.length = 0
  const tell = (event: string, value: object) => listeners[event]?.(value as never)
  return { app, calls, tell, events: { onReading: vi.fn(), onEnd: vi.fn() } }
}
const refusal = (code: string) => Object.assign(new Error(code), { code })

describe('안드로이드 앱의 창과 권한', () => {
  it('떠 있는 창으로 바뀐 것과 설정에서 바꾼 권한을 따라간다', async () => {
    const { app, tell } = await setup()
    expect(app.name).toBe('Baccarat Scoreboard')
    expect([app.isFloating.getSnapshot(), app.canOverlay.getSnapshot()]).toEqual([false, false])
    tell('surface', { isFloating: true, canOverlay: true })
    expect([app.isFloating.getSnapshot(), app.canOverlay.getSnapshot()]).toEqual([true, true])
  })

  it('앞의 화면이 읽던 중에 없어졌는지 알려 준다', async () => {
    expect((await setup()).app.wasCut).toBe(false)
    expect((await setup({ status: { isFloating: false, canOverlay: true, name: '앱', wasCut: true } })).app.wasCut).toBe(true)
  })

  it('비켜 갈 로드 판의 자리를 비율로 알려 준다', async () => {
    const { app, calls } = await setup()
    app.moveWindow({ x: 0, y: 0.5, width: 1, height: 0.25 })
    app.moveWindow(undefined)
    expect(calls).toEqual([['moveWindow', { board: '0,0.5,1,0.25' }], ['moveWindow', { board: undefined }]])
  })
})

describe('안드로이드 화면 공유', () => {
  it('고른 언어로 알림 문구를 주고, 장면은 Worker가 받게 한다', async () => {
    const { app, calls, events } = await setup()
    const reader = await app.openScreen(events)
    expect(calls).toEqual([['start', { title: 'Reading the screen', stop: 'Stop' }]])
    expect(reader.preview).toBe(preview)
    expect(FakeWorker.made[0]?.posted).toEqual([{ type: 'native', preview: target }])
  })

  it('멈추면 이 캡처만 끝낸다', async () => {
    const { app, calls, events } = await setup()
    const reader = await app.openScreen(events)
    reader.stop()
    expect(calls.at(-1)).toEqual(['stop', { id: 7 }])
    expect(FakeWorker.made[0]?.terminate).toHaveBeenCalledOnce()
    expect(events.onEnd).not.toHaveBeenCalled()
  })

  it.each(['locked', 'system', 'user'] as const)('앱이 %s로 끝났다고 하면 그 이유를 한 번만 알린다', async (reason) => {
    const { app, tell, events } = await setup()
    await app.openScreen(events)
    tell('ended', { reason })
    tell('ended', { reason })
    expect(events.onEnd).toHaveBeenCalledExactlyOnceWith(reason)
  })

  it('멈춘 직후 늦게 온 종료 알림이 없어진 세션을 부르지 않고, 시작 응답 전에 온 종료 알림은 놓치지 않는다', async () => {
    const { app, tell, events } = await setup()
    const first = await app.openScreen(events)
    first.stop()
    tell('ended', { reason: 'user' })
    expect(events.onEnd).not.toHaveBeenCalled()

    let resolveStart: (value: { id: number }) => void = () => {}
    const delayed = await setup({
      start: new Promise<{ id: number }>((resolve) => {
        resolveStart = resolve
      }),
    })
    const opening = delayed.app.openScreen(delayed.events)
    delayed.tell('ended', { reason: 'locked' })
    resolveStart({ id: 9 })
    await opening
    await vi.waitFor(() => expect(delayed.events.onEnd).toHaveBeenCalledExactlyOnceWith('locked'))
  })

  it('시작 응답 전에 끝난 캡처도 세션이 끊긴 이유를 알고, 맞추는 중에 멈춰 있지 않는다', async () => {
    let resolveStart: (value: { id: number }) => void = () => {}
    const { app, tell } = await setup({ start: new Promise<{ id: number }>((resolve) => (resolveStart = resolve)) })
    const { recorder, device } = fakeServices().services
    const profiles = { ...createValue(SCREEN_PROFILES), refresh: async () => {} }
    const calibrations = createValue([]) as unknown as CalibrationStore
    const capture = createCaptureSession({ recorder, device, profiles, calibrations, openScreen: app.openScreen, now: () => 0, newId: () => 'r' })
    const selecting = capture.selectScreen(SCREEN_PROFILES[0]!.id)
    tell('ended', { reason: 'locked' })
    resolveStart({ id: 9 })
    await selecting
    await vi.waitFor(() => expect(capture.getSnapshot()).toMatchObject({ state: 'lost', lostReason: 'locked' }))
    capture.dispose()
  })

  it('화면을 다시 고르다 취소해도 쓰던 캡처가 끊긴 것을 알린다', async () => {
    let count = 0
    const { app, tell, events } = await setup({
      get start() {
        count += 1
        return count === 1 ? { id: 1 } : refusal('cancelled')
      },
    })
    await app.openScreen(events)
    await expect(app.openScreen({ onReading: vi.fn(), onEnd: vi.fn() })).rejects.toMatchObject({ name: 'NotAllowedError' })
    tell('ended', { reason: 'system' })
    expect(events.onEnd).toHaveBeenCalledExactlyOnceWith('system')
  })

  it('화면을 다시 고르는 사이 쓰던 캡처가 끝나면 그 캡처에만 알리고 새 캡처는 끄지 않는다', async () => {
    let count = 0
    let start: (value: { id: number }) => void = () => {}
    const { app, tell, events, calls } = await setup({
      get start() {
        count += 1
        return count === 1 ? { id: 1 } : new Promise<{ id: number }>((resolve) => (start = resolve))
      },
    })
    await app.openScreen(events)
    const next = { onReading: vi.fn(), onEnd: vi.fn() }
    const opening = app.openScreen(next)
    tell('ended', { reason: 'locked' })
    start({ id: 2 })
    await opening
    expect(events.onEnd).toHaveBeenCalledExactlyOnceWith('locked')
    expect(next.onEnd).not.toHaveBeenCalled()
    expect(calls).not.toContainEqual(['stop', { id: 2 }])
    tell('ended', { reason: 'user' })
    expect(next.onEnd).toHaveBeenCalledExactlyOnceWith('user')
  })

  it('동의하지 않으면 브라우저와 같은 오류로, 시작하지 못하면 그 오류로 거절한다', async () => {
    const { app, events } = await setup({ start: refusal('cancelled') })
    await expect(app.openScreen(events)).rejects.toMatchObject({ name: 'NotAllowedError' })
    const failed = await setup({ start: refusal('failed') })
    await expect(failed.app.openScreen(events)).rejects.toMatchObject({ code: 'failed' })
    expect(FakeWorker.made).toHaveLength(0)
  })

  it('Worker를 만들지 못하면 시작한 캡처를 끝낸다', async () => {
    const { app, calls, events } = await setup()
    vi.stubGlobal('Worker', class { constructor() { throw new Error('blocked') } })
    await expect(app.openScreen(events)).rejects.toThrow('blocked')
    expect(calls.at(-1)).toEqual(['stop', { id: 7 }])
  })
})

describe('파일 저장', () => {
  it.each([
    [undefined, 'saved'],
    [refusal('cancelled'), 'cancelled'],
    [refusal('failed'), 'failed'],
  ])('%s이면 %s', async (answer, result) => {
    const { app, calls } = await setup({ saveFile: answer })
    expect(await app.saveFile('기록.json', '{}', 'application/json')).toBe(result)
    expect(calls).toEqual([['saveFile', { name: '기록.json', content: '{}', type: 'application/json' }]])
  })
})

describe('안드로이드 서버 연동', () => {
  it('서버 주소가 없는 기본 빌드에서는 계정 기능을 끄고, 서버가 연결된 빌드에서는 네이티브 API 중계를 연다', async () => {
    const offline = await setup()
    expect(features.account).toBe(false)
    expect(offline.app.apiFetch).toBeUndefined()

    const connected = await setup({
      status: { isFloating: false, canOverlay: true, name: '앱', hasServer: true },
      api: { status: 200, body: '{"id":"u1","email":"a@b.co","locale":"ko","plan":"free"}', contentType: 'application/json' },
    })
    expect(features.account).toBe(true)
    expect(connected.app.apiFetch).toBeTypeOf('function')
    const response = await connected.app.apiFetch!('/api/v1/me', { method: 'GET' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ email: 'a@b.co' })
    expect(connected.calls).toEqual([['api', { method: 'GET', path: '/api/v1/me' }]])
  })

  const status = { isFloating: false, canOverlay: true, name: '앱', hasServer: true }
  /** 네이티브가 언제 답할지 시험이 정한다. */
  async function waiting() {
    let resolve: (reply: object) => void = () => {}
    let reject: (error: Error) => void = () => {}
    const api = new Promise<object>((...settle) => ([resolve, reject] = settle))
    const { app, calls } = await setup({ status, api })
    return { send: app.apiFetch!, calls, resolve, reject }
  }
  /** 같은 신호로 웹의 fetch가 끝나는 오류 */
  const webError = (signal: AbortSignal) => fetch('data:,', { signal }).catch((error: unknown) => error)

  it('네이티브가 답하지 않아도 API의 제한 시간이 되면 연결 오류로 끝난다', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    const { send } = await waiting()
    const asking = createApiClient(send).me()
    expect(timeout).toHaveBeenCalledExactlyOnceWith(20_000)
    limit.abort(new DOMException('timeout', 'TimeoutError'))
    await expect(asking).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
    timeout.mockRestore()
  })

  it.each([
    ['그만두면', undefined],
    ['시간이 지나면', new DOMException('timeout', 'TimeoutError')],
  ])('%s 웹의 fetch와 같은 오류로 끝나고, 늦게 온 답은 버린다', async (_, reason) => {
    for (const late of ['resolve', 'reject'] as const) {
      const stop = new AbortController()
      const native = await waiting()
      const asking = native.send('/api/v1/me', { signal: stop.signal })
      stop.abort(reason)
      const error = await asking.catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(DOMException)
      expect(error).toBe(await webError(stop.signal))
      expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0)
      if (late === 'resolve') native.resolve({ status: 200, body: '{}' })
      else native.reject(refusal('network'))
      await expect(asking).rejects.toBe(error)
    }
  })

  it('이미 끊긴 신호로는 네이티브를 부르지 않는다', async () => {
    const { send, calls } = await waiting()
    const signal = AbortSignal.abort()
    const error = await send('/api/v1/me', { signal }).catch((caught: unknown) => caught)
    expect(error).toBe(await webError(signal))
    expect(calls).toEqual([])
  })

  it('제때 온 답과 거절은 그대로 전하고, 신호에 리스너를 남기지 않는다', async () => {
    const { signal } = new AbortController()
    const answered = await waiting()
    const asking = answered.send('/api/v1/me', { signal })
    answered.resolve({ status: 200, body: '{}' })
    expect((await asking).status).toBe(200)

    const refused = await waiting()
    const failing = refused.send('/api/v1/me', { signal })
    const network = refusal('network')
    refused.reject(network)
    await expect(failing).rejects.toBe(network)
    expect(getEventListeners(signal, 'abort')).toHaveLength(0)
  })
})
