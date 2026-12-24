import { describe, expect, it, vi } from 'vitest'
import { createFakeChannels, createFakeLocks, createManualTimer, until } from './testing/fakes.ts'
import { createWriterLock } from './writerLock.ts'

function setup(options: { locks?: boolean; channels?: boolean } = {}) {
  const locks = options.locks === false ? undefined : createFakeLocks()
  const channels = createFakeChannels()
  const timer = createManualTimer()
  const make = () =>
    createWriterLock({
      name: 'w',
      locks,
      createChannel: options.channels === false ? () => null : channels,
      schedule: timer.schedule,
    })
  return { make, timer }
}

describe('writerLock', () => {
  it('먼저 연 탭만 기록한다', async () => {
    const { make } = setup()
    const first = make()
    const second = make()
    await first.start()
    await second.start()
    expect([first.isWriter(), second.isWriter()]).toEqual([true, false])
  })

  it('넘겨 달라고 하면 저장이 끝난 뒤 권한을 놓는다', async () => {
    const { make, timer } = setup()
    const first = make()
    const second = make()
    await first.start()
    await second.start()
    let finish = () => {}
    first.setBeforeRelease(() => new Promise<void>((resolve) => (finish = resolve)))
    const claim = second.claim()
    await until(() => !first.isWriter())
    expect(first.holdsLock()).toBe(true)
    expect(second.isWriter()).toBe(false)
    finish()
    await claim
    expect([first.holdsLock(), second.isWriter()]).toEqual([false, true])
    expect(timer.size).toBe(0)
  })

  it('권한을 넘겨주는 도중에 다시 claim해도 상대 탭의 저장을 강탈하지 않고 정식으로 되찾는다', async () => {
    const { make } = setup()
    const first = make()
    const second = make()
    await first.start()
    await second.start()
    let finishFirst = () => {}
    let secondAsked = false
    first.setBeforeRelease(() => new Promise<void>((resolve) => (finishFirst = resolve)))
    second.setBeforeRelease(async () => {
      secondAsked = true
    })
    const toSecond = second.claim()
    await until(() => !first.isWriter())
    const backToFirst = first.claim()
    finishFirst()
    await toSecond
    await backToFirst
    expect(secondAsked).toBe(true)
    expect([first.isWriter(), second.isWriter()]).toEqual([true, false])
  })

  it('1초 안에 못 받으면 가져오고 기존 탭은 읽기 전용이 된다', async () => {
    const { make, timer } = setup()
    const first = make()
    const second = make()
    await first.start()
    first.setBeforeRelease(() => new Promise<void>(() => {}))
    const listener = vi.fn()
    first.subscribe(listener)
    const claim = second.claim()
    await until(() => !first.isWriter())
    timer.fire()
    await claim
    await until(() => !first.holdsLock())
    expect(second.isWriter()).toBe(true)
    expect(listener).toHaveBeenCalled()
  })

  it('BroadcastChannel이 없으면 시간이 지난 뒤 가져온다', async () => {
    const { make, timer } = setup({ channels: false })
    const first = make()
    const second = make()
    await first.start()
    const claim = second.claim()
    timer.fire()
    await claim
    await until(() => !first.holdsLock())
    expect(second.isWriter()).toBe(true)
  })

  it('Web Locks가 없으면 읽기 전용으로 시작하고 claim해야 기록한다', async () => {
    const { make, timer } = setup({ locks: false })
    const first = make()
    const second = make()
    await first.start()
    expect(first.isWriter()).toBe(false)
    const a = first.claim()
    timer.fire()
    await a
    const b = second.claim()
    await until(() => !first.isWriter())
    timer.fire()
    await b
    expect([first.isWriter(), second.isWriter()]).toEqual([false, true])
  })

  it('dispose하면 권한을 놓는다', async () => {
    const { make } = setup()
    const first = make()
    await first.start()
    first.dispose()
    const second = make()
    await until(() => true)
    await second.start()
    expect([first.isWriter(), second.isWriter()]).toEqual([false, true])
  })
})
