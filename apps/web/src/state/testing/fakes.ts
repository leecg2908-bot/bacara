// 테스트 전용 가짜. Web Locks와 BroadcastChannel을 한 프로세스 안에서 흉내 낸다.
import type { ChannelFactory, ChannelLike } from '../../storage/db.ts'
import type { LockManagerLike, LockRequestOptions } from '../writerLock.ts'

interface Holder {
  steal(): void
}

export function createFakeLocks(): LockManagerLike {
  const held = new Map<string, Holder>()
  const queues = new Map<string, Array<() => void>>()

  const grant = (name: string, callback: (lock: unknown) => unknown) =>
    new Promise<unknown>((resolve, reject) => {
      let stolen = false
      const holder: Holder = {
        steal() {
          stolen = true
          reject(new DOMException('stolen', 'AbortError'))
        },
      }
      held.set(name, holder)
      queueMicrotask(() => {
        const settle = (finish: () => void) => {
          if (stolen) return
          held.delete(name)
          finish()
          queues.get(name)?.shift()?.()
        }
        void Promise.resolve(callback({ name })).then(
          (value) => settle(() => resolve(value)),
          (error: unknown) => settle(() => reject(error)),
        )
      })
    })

  return {
    request(name: string, options: LockRequestOptions, callback: (lock: unknown) => unknown) {
      if (options.steal) {
        held.get(name)?.steal()
        return grant(name, callback)
      }
      if (!held.has(name)) return grant(name, callback)
      if (options.ifAvailable) return Promise.resolve().then(() => callback(null))
      return new Promise((resolve, reject) => {
        const queue = queues.get(name) ?? []
        queues.set(name, queue)
        const run = () => void grant(name, callback).then(resolve, reject)
        queue.push(run)
        options.signal?.addEventListener('abort', () => {
          const index = queue.indexOf(run)
          if (index < 0) return
          queue.splice(index, 1)
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    },
  }
}

export function createFakeChannels(): ChannelFactory {
  const channels = new Set<ChannelLike & { name: string }>()
  return (name) => {
    const channel: ChannelLike & { name: string } = {
      name,
      onmessage: null,
      postMessage(data) {
        for (const other of channels) {
          if (other !== channel && other.name === name) queueMicrotask(() => other.onmessage?.({ data }))
        }
      },
      close() {
        channels.delete(channel)
      },
    }
    channels.add(channel)
    return channel
  }
}

/** 시간을 기다리지 않고 직접 실행하는 타이머 */
export function createManualTimer() {
  const pending = new Set<() => void>()
  return {
    schedule(callback: () => void) {
      pending.add(callback)
      return () => void pending.delete(callback)
    },
    fire() {
      for (const callback of [...pending]) {
        pending.delete(callback)
        callback()
      }
    },
    get size() {
      return pending.size
    },
  }
}

export function createIds() {
  let next = 0
  return () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`
}

/** 조건이 참이 될 때까지 이벤트 루프를 돌린다. 시간을 기다리지 않는다. */
export async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('condition was not met')
}
