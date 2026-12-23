// 기기 상태. 저장하지 않는다 (resources.yaml device_status).
import type { DeviceStatus } from '@scoreboard/core'
import type { DeviceStatusStore, Readable, Unsubscribe } from './types.ts'

/** window에서 쓰는 부분만 */
export interface DeviceEnvironment {
  navigator: {
    onLine: boolean
    userAgent: string
    userAgentData?: { mobile?: boolean }
    maxTouchPoints?: number
    mediaDevices?: { getDisplayMedia?: unknown }
  }
  documentPictureInPicture?: unknown
  Capacitor?: unknown
  addEventListener(type: 'online' | 'offline', listener: () => void): void
  removeEventListener(type: 'online' | 'offline', listener: () => void): void
}

export interface DeviceStatusOptions {
  saveState: Readable<DeviceStatus['saveState']>
  writer: { isWriter(): boolean; subscribe(listener: () => void): Unsubscribe }
  claimWriter: () => Promise<void>
  env: DeviceEnvironment
}

function platformOf({ Capacitor, navigator }: DeviceEnvironment): DeviceStatus['platform'] {
  if (Capacitor !== undefined) return 'android'
  const { userAgent, userAgentData, maxTouchPoints = 0 } = navigator
  const mobile =
    userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/.test(userAgent) ||
    // iPadOS는 Macintosh로 알린다.
    (userAgent.includes('Macintosh') && maxTouchPoints > 1)
  return mobile ? 'mobile-web' : 'desktop-web'
}

export function createDeviceStatus(options: DeviceStatusOptions): DeviceStatusStore & { dispose(): void } {
  const { saveState, writer, env } = options
  const listeners = new Set<() => void>()
  const capture = typeof env.navigator.mediaDevices?.getDisplayMedia === 'function'
  const float = env.documentPictureInPicture !== undefined
  const platform = platformOf(env)

  const read = (): DeviceStatus => ({
    saveState: saveState.getSnapshot(),
    isWriter: writer.isWriter(),
    isOnline: env.navigator.onLine,
    canCapture: capture,
    canFloat: float,
    platform,
  })
  let snapshot = read()

  function refresh() {
    const next = read()
    if (
      next.saveState === snapshot.saveState &&
      next.isWriter === snapshot.isWriter &&
      next.isOnline === snapshot.isOnline
    ) {
      return
    }
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const stops = [saveState.subscribe(refresh), writer.subscribe(refresh)]
  env.addEventListener('online', refresh)
  env.addEventListener('offline', refresh)

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    claimWriter: options.claimWriter,
    dispose() {
      for (const stop of stops) stop()
      env.removeEventListener('online', refresh)
      env.removeEventListener('offline', refresh)
      listeners.clear()
    },
  }
}
