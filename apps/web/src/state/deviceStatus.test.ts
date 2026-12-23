import { describe, expect, it, vi } from 'vitest'
import { createDeviceStatus, type DeviceEnvironment } from './deviceStatus.ts'
import { createValue } from './value.ts'

function environment(overrides: Partial<DeviceEnvironment> = {}) {
  const target = new EventTarget()
  const env: DeviceEnvironment = {
    navigator: { onLine: true, userAgent: 'Mozilla/5.0 (Macintosh)' },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    ...overrides,
  }
  return { env, target }
}

function make(env: DeviceEnvironment) {
  const saveState = createValue<'saving' | 'saved' | 'failed'>('saved')
  let writer = true
  const listeners = new Set<() => void>()
  const claim = vi.fn(async () => {})
  const device = createDeviceStatus({
    saveState,
    writer: { isWriter: () => writer, subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)) },
    claimWriter: claim,
    env,
  })
  const setWriter = (next: boolean) => {
    writer = next
    listeners.forEach((l) => l())
  }
  return { device, saveState, setWriter, claim }
}

describe('deviceStatus', () => {
  it('저장 상태와 기록 권한을 따라간다. 실패는 저장됨이 아니다', async () => {
    const { device, saveState, setWriter, claim } = make(environment().env)
    const first = device.getSnapshot()
    expect(first).toEqual({
      saveState: 'saved', isWriter: true, isOnline: true, canCapture: false, canFloat: false, platform: 'desktop-web',
    })
    saveState.set('failed')
    setWriter(false)
    expect(device.getSnapshot()).toMatchObject({ saveState: 'failed', isWriter: false })
    await device.claimWriter()
    expect(claim).toHaveBeenCalledOnce()
  })

  it('online/offline을 반영하고 dispose 뒤에는 듣지 않는다', () => {
    const { env, target } = environment()
    const { device } = make(env)
    const listener = vi.fn()
    device.subscribe(listener)
    env.navigator.onLine = false
    target.dispatchEvent(new Event('offline'))
    expect(device.getSnapshot().isOnline).toBe(false)
    env.navigator.onLine = true
    target.dispatchEvent(new Event('online'))
    expect(device.getSnapshot().isOnline).toBe(true)
    expect(listener).toHaveBeenCalledTimes(2)
    device.dispose()
    env.navigator.onLine = false
    target.dispatchEvent(new Event('offline'))
    expect(device.getSnapshot().isOnline).toBe(true)
  })

  it('화면 공유와 떠 있는 창 지원을 알린다', () => {
    const { env } = environment({ documentPictureInPicture: {} })
    env.navigator.mediaDevices = { getDisplayMedia: () => {} }
    expect(make(env).device.getSnapshot()).toMatchObject({ canCapture: true, canFloat: true })
  })

  it.each([
    [{ userAgent: 'Mozilla/5.0 (iPhone) Mobile' }, 'mobile-web'],
    [{ userAgent: 'Mozilla/5.0 (Linux; Android 14)' }, 'mobile-web'],
    [{ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }, 'mobile-web'],
    [{ userAgent: 'x', userAgentData: { mobile: true } }, 'mobile-web'],
    [{ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, 'desktop-web'],
  ])('%o -> %s', (navigator, platform) => {
    const { env } = environment({ navigator: { onLine: true, ...navigator } })
    expect(make(env).device.getSnapshot().platform).toBe(platform)
  })

  it('Capacitor가 있으면 android이고, 브라우저 기능이 없어도 앱의 캡처와 창을 쓴다', () => {
    expect(make(environment({ Capacitor: {} }).env).device.getSnapshot()).toMatchObject({ platform: 'android', canCapture: true, canFloat: true })
  })
})
