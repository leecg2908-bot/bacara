import { describe, expect, it, vi } from 'vitest'
import { watchForUpdate } from './appUpdate.ts'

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

  it('처음 설치할 때는 새 버전이라고 하지 않는다', async () => {
    const { container, registration } = fakeContainer({ controlled: false })
    const update = await watchForUpdate(container, vi.fn())
    const worker = Object.assign(new EventTarget(), { state: 'installed' })
    registration.installing = worker
    registration.dispatchEvent(new Event('updatefound'))
    worker.dispatchEvent(new Event('statechange'))
    expect(update.ready.getSnapshot()).toBe(false)
  })
})
