import { describe, expect, it, vi } from 'vitest'
import { canReload, reloadOnMissingChunk, watchForUpdate } from './appUpdate.ts'
import { fakeServices } from './testing/fakeServices.ts'

function fakeContainer({ controlled = true, waiting = false } = {}) {
  const registration = Object.assign(new EventTarget(), {
    waiting: waiting ? { postMessage: vi.fn() } : null,
    installing: null as (EventTarget & { state: string }) | null,
  })
  const container = Object.assign(new EventTarget(), {
    controller: controlled ? {} : null,
    register: vi.fn(async () => registration),
  })
  return { container: container as unknown as ServiceWorkerContainer, registration, raw: container }
}

describe('watchForUpdate', () => {
  it('기다리는 새 버전이 있으면 알리고, 적용하기 전에는 새로고침하지 않는다', async () => {
    const { container, registration, raw } = fakeContainer({ waiting: true })
    const reload = vi.fn()
    const update = await watchForUpdate(container, reload)
    expect(update.ready.getSnapshot()).toBe(true)
    // 다른 탭이 적용해 관리자가 바뀌어도 이 탭의 기록 화면을 다시 열지 않는다.
    raw.dispatchEvent(new Event('controllerchange'))
    expect(reload).not.toHaveBeenCalled()

    update.apply()
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith('skip-waiting')
    raw.dispatchEvent(new Event('controllerchange'))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('쓰는 동안 새 버전 설치가 끝나면 알린다', async () => {
    const { container, registration } = fakeContainer()
    const update = await watchForUpdate(container, vi.fn())
    expect(update.ready.getSnapshot()).toBe(false)
    const worker = Object.assign(new EventTarget(), { state: 'installing' })
    registration.installing = worker
    registration.dispatchEvent(new Event('updatefound'))
    worker.state = 'installed'
    worker.dispatchEvent(new Event('statechange'))
    expect(update.ready.getSnapshot()).toBe(true)
  })

  it('설치하는 도중에 새로고침해도 설치가 끝나면 알린다', async () => {
    const { container, registration } = fakeContainer()
    // 새 페이지가 열릴 때는 updatefound가 이미 지나가 다시 오지 않는다.
    const worker = Object.assign(new EventTarget(), { state: 'installing' })
    registration.installing = worker
    const update = await watchForUpdate(container, vi.fn())
    expect(update.ready.getSnapshot()).toBe(false)
    worker.state = 'installed'
    worker.dispatchEvent(new Event('statechange'))
    expect(update.ready.getSnapshot()).toBe(true)
  })

  it('처음 설치할 때는 새 버전이라고 하지 않는다', async () => {
    const { container, registration } = fakeContainer({ controlled: false })
    const update = await watchForUpdate(container, vi.fn())
    const worker = Object.assign(new EventTarget(), { state: 'installed' })
    registration.installing = worker
    registration.dispatchEvent(new Event('updatefound'))
    worker.dispatchEvent(new Event('statechange'))
    expect(update.ready.getSnapshot()).toBe(false)
  })

  it('다른 탭이 이미 적용했으면 새로고침이 필요하다고 알리고, 누르면 바로 새로고침한다', async () => {
    const { container, raw } = fakeContainer()
    const reload = vi.fn()
    const update = await watchForUpdate(container, reload)
    raw.dispatchEvent(new Event('controllerchange'))
    expect(update.ready.getSnapshot()).toBe(true)
    expect(reload).not.toHaveBeenCalled()

    update.apply()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('처음 설치한 서비스 워커가 화면을 맡을 때는 알리지 않고, 그다음에 바뀌면 알린다', async () => {
    const { container, raw } = fakeContainer({ controlled: false })
    const update = await watchForUpdate(container, vi.fn())
    raw.controller = {}
    raw.dispatchEvent(new Event('controllerchange'))
    expect(update.ready.getSnapshot()).toBe(false)
    raw.dispatchEvent(new Event('controllerchange'))
    expect(update.ready.getSnapshot()).toBe(true)
  })

  it('눌러 둔 적용을 그만두면 나중에 새 버전이 켜져도 새로고침하지 않는다', async () => {
    const { container, raw } = fakeContainer({ waiting: true })
    const reload = vi.fn()
    const update = await watchForUpdate(container, reload)
    update.apply()
    update.cancel()
    raw.dispatchEvent(new Event('controllerchange'))
    expect(reload).not.toHaveBeenCalled()
    expect(update.ready.getSnapshot()).toBe(true)
  })
})

describe('reloadOnMissingChunk', () => {
  const view = () => {
    const store = new Map<string, string>()
    return Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      } as Storage,
    })
  }
  const fire = (target: EventTarget) => {
    const event = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  it('lazy 화면 파일을 받지 못하면 한 번 새로고침하고, 곧바로 또 실패하면 무한 새로고침하지 않는다', () => {
    const reload = vi.fn()
    let time = 100_000
    const target = view()
    reloadOnMissingChunk(target, reload, () => true, () => time)
    expect(fire(target).defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    // 새로고침한 직후의 실패는 서버 문제다. 화면의 오류 안내에 맡긴다.
    expect(fire(target).defaultPrevented).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    // 한참 지나 다시 일어난 것은 그사이의 새 배포 때문이므로 또 새로고침한다.
    time += 61_000
    expect(fire(target).defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('저장소를 쓸 수 없으면 무한 새로고침을 막을 수 없어 새로고침하지 않는다', () => {
    const reload = vi.fn()
    const denied = Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: () => {
          throw new Error('denied')
        },
      } as unknown as Storage,
    })
    reloadOnMissingChunk(denied, reload, () => true)
    expect(fire(denied).defaultPrevented).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('저장하지 못한 판이 있거나 화면을 공유하는 동안에는 새로고침하지 않고, 끝나면 다시 한다', () => {
    const { services, device, screen } = fakeServices()
    const reload = vi.fn()
    const target = view()
    reloadOnMissingChunk(target, reload, () => canReload(services))
    for (const saveState of ['saving', 'failed'] as const) {
      device.set({ ...device.getSnapshot(), saveState })
      expect(fire(target).defaultPrevented, saveState).toBe(false)
    }
    device.set({ ...device.getSnapshot(), saveState: 'saved' })
    for (const state of ['calibrating', 'syncing', 'tracking', 'hold'] as const) {
      screen.session.set({ ...screen.session.getSnapshot(), state })
      expect(fire(target).defaultPrevented, state).toBe(false)
    }
    expect(reload).not.toHaveBeenCalled()
    screen.session.set({ ...screen.session.getSnapshot(), state: 'lost' })
    expect(fire(target).defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
  })
})
