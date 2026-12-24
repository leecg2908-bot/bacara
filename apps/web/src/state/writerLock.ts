// 한 탭만 기록한다 (TRD 5장, 사용자 플로우 9장).
// Web Locks를 잡고 있는 방식은 nine-road-baccarat-lab(MIT) src/game/tableLease.ts의 구조를 참고했다.
// 이 잠금은 화면의 읽기 전용 표시를 맡는다. 늦게 끝난 저장은 shoeStore의 기록 권한 토큰이 막는다.
import { browserChannel, type ChannelFactory } from '../storage/db.ts'
import type { Unsubscribe } from './types.ts'

export interface LockRequestOptions {
  ifAvailable?: boolean
  steal?: boolean
  signal?: AbortSignal
}

export interface LockManagerLike {
  request(name: string, options: LockRequestOptions, callback: (lock: unknown) => unknown): Promise<unknown>
}

export interface WriterLock {
  /** 입력을 받아도 되는지 */
  isWriter(): boolean
  /** 저장해도 되는지. 권한을 넘기는 동안에도 참이다. */
  holdsLock(): boolean
  subscribe(listener: () => void): Unsubscribe
  /** 비어 있으면 잡는다. 다른 탭이 갖고 있으면 읽기 전용으로 남는다. */
  start(): Promise<void>
  /** 넘겨 달라고 요청하고, 시간 안에 못 받으면 가져온다. */
  claim(): Promise<void>
  /** 권한을 놓기 전에 끝낼 일 */
  setBeforeRelease(handler: () => Promise<void>): void
  /** 바로 읽기 전용이 된다. */
  revoke(): void
  dispose(): void
}

export interface WriterLockOptions {
  name: string
  locks: LockManagerLike | undefined
  createChannel?: ChannelFactory
  /** 취소 함수를 돌려준다. */
  schedule?: (callback: () => void, ms: number) => () => void
  timeoutMs?: number
}

const RELEASE_REQUEST = 'release-request'

export function createWriterLock(options: WriterLockOptions): WriterLock {
  const { name, locks, timeoutMs = 1000 } = options
  const schedule =
    options.schedule ??
    ((callback: () => void, ms: number) => {
      const id = setTimeout(callback, ms)
      return () => clearTimeout(id)
    })
  const channel = (options.createChannel ?? browserChannel)(name)
  const listeners = new Set<() => void>()

  let state: 'none' | 'writer' | 'releasing' = 'none'
  let release: (() => void) | null = null
  /** 몇 번째로 잡은 권한인지. 옛 요청의 늦은 결과를 걸러낸다. */
  let grant = 0
  let claiming: Promise<void> | null = null
  let releasing: Promise<void> | null = null
  let disposed = false
  let beforeRelease = () => Promise.resolve()

  function set(next: typeof state) {
    if (state === next) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  function drop() {
    grant++
    release?.()
    release = null
    set('none')
  }

  function hold(manager: LockManagerLike, request: LockRequestOptions): Promise<boolean> {
    return new Promise((resolve) => {
      let mine = -1
      manager
        .request(name, request, (lock) => {
          if (!lock || disposed) {
            resolve(false)
            return undefined
          }
          return new Promise<void>((done) => {
            mine = ++grant
            release = done
            set('writer')
            resolve(true)
          })
        })
        .catch(() => {
          // 다른 탭이 steal로 가져갔거나, 기다리다 취소했다.
          if (mine === grant) {
            release = null
            set('none')
          }
          resolve(false)
        })
    })
  }

  async function take() {
    // 권한을 넘겨주는 중이었으면 먼저 끝낸 뒤 상대 탭에 정식으로 요청한다.
    if (releasing) await releasing
    if (state === 'writer' || disposed) return
    channel?.postMessage(RELEASE_REQUEST)
    if (!locks) {
      // 상대가 저장하고 내려놓을 시간을 준다. 그 뒤의 늦은 저장은 토큰이 막는다.
      await new Promise<void>((resolve) => schedule(resolve, timeoutMs))
      if (!disposed) set('writer')
      return
    }
    const controller = new AbortController()
    const cancel = schedule(() => controller.abort(), timeoutMs)
    const received = await hold(locks, { signal: controller.signal })
    cancel()
    if (!received && !disposed) await hold(locks, { steal: true })
  }

  if (channel) {
    channel.onmessage = ({ data }) => {
      if (data !== RELEASE_REQUEST || state !== 'writer') return
      set('releasing')
      const current = grant
      releasing = beforeRelease()
        .catch(() => {})
        .then(() => {
          releasing = null
          if (current === grant) drop()
        })
    }
  }

  return {
    isWriter: () => state === 'writer',
    holdsLock: () => state !== 'none',
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async start() {
      // Web Locks가 없으면 읽기 전용으로 시작한다. 사용자가 claim해야 기록한다.
      if (locks) await hold(locks, { ifAvailable: true })
    },
    claim() {
      if (state === 'writer' || disposed) return Promise.resolve()
      claiming ??= take().finally(() => (claiming = null))
      return claiming
    },
    setBeforeRelease(handler) {
      beforeRelease = handler
    },
    revoke: drop,
    dispose() {
      disposed = true
      drop()
      listeners.clear()
      channel?.close()
    },
  }
}
