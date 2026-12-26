// 안드로이드 앱이 웹 화면에 주는 기능. 화면을 읽고 기록하는 일은 모두 웹에서 한다.
// 앱 쪽 구현은 apps/android의 ScreenPlugin.kt에 있다.
import type { FrameEndReason } from '@scoreboard/vision'
import { connectWorker, type OpenScreen } from '../capture/screenReader.ts'
import { features } from '../features.ts'
import { dictionaries } from '../i18n/dictionary.ts'
import type { AndroidApp, SettingsStore } from '../state/types.ts'
import { createValue } from '../state/value.ts'

interface Surface {
  isFloating: boolean
  canOverlay: boolean
}

interface Status extends Surface {
  name: string
  wasCut?: boolean
  hasServer?: boolean
}

interface NativeApiReply {
  status: number
  body?: string
  contentType?: string
  retryAfter?: string
}

/** Capacitor가 화면에 넣어 주는 것 가운데 쓰는 부분. 웹 라이브러리는 따로 싣지 않는다. */
export interface NativeBridge {
  nativePromise(plugin: 'Screen', method: string, options?: object): Promise<unknown>
  addListener(plugin: 'Screen', event: 'surface', listener: (surface: Surface) => void): void
  addListener(plugin: 'Screen', event: 'ended', listener: (ended: { reason: FrameEndReason }) => void): void
}

/**
 * 네이티브에 건 요청은 도중에 취소할 수 없다. 신호가 끊기면 웹의 fetch처럼 끊은 이유로 끝내고, 늦게 온 답은 버린다.
 * 그때도 서버에는 닿았을 수 있다.
 */
function untilAborted<T>(ask: () => Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return ask()
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted()
    const answer = ask()
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    void answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** 앱이 거절한 이유. 사용자가 고르지 않았거나, 고른 뒤 캡처가 시작되기 전에 중단하면 cancelled다. */
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code

/** 화면을 읽는 데 쓰는 것 */
export interface AndroidScreen {
  openScreen: OpenScreen
  /** 앞의 웹 화면이 읽던 중에 없어졌다. 앱이 꺼졌거나 시스템이 웹 화면만 끝냈다. */
  wasCut: boolean
  /** 서버 주소가 설정된 빌드에서 네이티브 Keystore 토큰을 붙여 API를 부른다. */
  apiFetch?: typeof fetch
}

export async function createAndroidApp(bridge: NativeBridge, settings: SettingsStore): Promise<AndroidApp & AndroidScreen> {
  const call = (method: string, options: object = {}) => bridge.nativePromise('Screen', method, options)
  const status = (await call('status')) as Status
  const hasServer = Boolean(status.hasServer)
  features.account = hasServer
  const isFloating = createValue(status.isFloating)
  const canOverlay = createValue(status.canOverlay)
  type OnEnd = (reason: FrameEndReason) => void
  /** 지금 쓰는 캡처의 끝을 받는다. 화면을 다시 고르는 동안에도 앞 캡처는 살아 있다. */
  let endScreen: OnEnd | null = null
  /** 시작 응답을 기다리는 캡처의 끝을 받는다. */
  let endPending: OnEnd | null = null

  const apiFetch: typeof fetch | undefined = hasServer
    ? async (input, init) => {
        const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url
        if (!path.startsWith('/api/v1/')) return fetch(input, init)
        const options = { method: init?.method ?? 'GET', path, ...(typeof init?.body === 'string' && { body: init.body }) }
        const reply = (await untilAborted(() => call('api', options), init?.signal)) as NativeApiReply
        const headers = new Headers()
        if (reply.contentType) headers.set('content-type', reply.contentType)
        if (reply.retryAfter) headers.set('retry-after', reply.retryAfter)
        return new Response(reply.status === 204 ? null : (reply.body ?? ''), { status: reply.status, headers })
      }
    : undefined

  bridge.addListener('Screen', 'surface', (next) => {
    canOverlay.set(next.canOverlay)
    isFloating.set(next.isFloating)
  })
  bridge.addListener('Screen', 'ended', ({ reason }) => {
    // 앱은 새 캡처로 바뀐 앞 캡처의 끝을 알리지 않는다. 앞 캡처가 살아 있을 때 온 알림은 그 캡처의 것이다.
    const end = endScreen ?? endPending
    endScreen = null
    end?.(reason)
  })

  return {
    name: status.name,
    wasCut: status.wasCut ?? false,
    ...(apiFetch && { apiFetch }),
    isFloating,
    canOverlay,
    allowOverlay: () => void call('allowOverlay'),
    leave: () => void call('leave'),
    openApp: () => void call('openApp'),
    closeWindow: () => void call('closeWindow'),
    moveWindow: (board) => void call('moveWindow', { board: board && [board.x, board.y, board.width, board.height].join() }),

    async saveFile(name, content, type) {
      try {
        await call('saveFile', { name, content, type })
        return 'saved'
      } catch (error) {
        return codeOf(error) === 'cancelled' ? 'cancelled' : 'failed'
      }
    },

    async openScreen(events) {
      const words = dictionaries[settings.getSnapshot().locale].android.notification
      // 시작 응답이 오기 전에 끊김 알림이 먼저 도착해도 놓치지 않는다.
      let earlyEnd: FrameEndReason | null = null
      const pendingEnd = (reason: FrameEndReason) => void (earlyEnd = reason)
      endPending = pendingEnd
      let id: number
      try {
        id = ((await call('start', words)) as { id: number }).id
        endScreen = pendingEnd
      } catch (error) {
        // 화면을 고르지 않은 것은 브라우저와 같은 오류로 알린다.
        throw codeOf(error) === 'cancelled' ? new DOMException('cancelled', 'NotAllowedError') : error
      } finally {
        if (endPending === pendingEnd) endPending = null
      }
      let onEnd: OnEnd | null = null
      // 번호를 함께 보내, 그사이에 새로 시작한 캡처를 끝내지 않는다.
      const release = () => {
        // 앱은 멈춰 달라는 캡처의 끝도 알린다. 다음 캡처의 끝으로 받지 않게 버린다.
        if (onEnd && endScreen === onEnd) endScreen = () => {}
        void call('stop', { id })
      }
      try {
        const canvas = document.createElement('canvas')
        const preview = canvas.captureStream()
        const { reader, send, end } = connectWorker(events, { preview, release })
        onEnd = end
        if (endScreen === pendingEnd) endScreen = end
        const target = canvas.transferControlToOffscreen()
        send({ type: 'native', preview: target }, [target])
        // 부르는 쪽은 reader를 받기 전에 온 끝을 이 화면의 것으로 알아보지 못한다.
        if (earlyEnd) setTimeout(end, 0, earlyEnd)
        return reader
      } catch (error) {
        if (endScreen === pendingEnd) endScreen = null
        release()
        throw error
      }
    },
  }
}
