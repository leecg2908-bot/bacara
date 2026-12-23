// 서비스 워커 등록과 새 버전 적용. 사용자가 누르기 전에는 새 버전으로 바꾸지 않는다.
import type { Readable } from './state/types.ts'
import { createValue } from './state/value.ts'

interface AppUpdate {
  ready: Readable<boolean>
  apply(): void
}

export async function watchForUpdate(container: ServiceWorkerContainer, reload: () => void, ready = createValue(false)): Promise<AppUpdate> {
  const registration = await container.register('/sw.js', { updateViaCache: 'none' })
  let applying = false

  // 처음 설치할 때는 지금 화면이 이미 최신이다.
  const announce = () => container.controller && ready.set(true)
  if (registration.waiting) announce()
  registration.addEventListener('updatefound', () => {
    const { installing } = registration
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') announce()
    })
  })
  container.addEventListener('controllerchange', () => {
    // 다른 탭에서 적용한 경우에는 이 탭을 다시 열지 않는다.
    if (applying) reload()
  })
  return {
    ready,
    apply() {
      applying = true
      registration.waiting?.postMessage('skip-waiting')
    },
  }
}

const ready = createValue(false)
let update: AppUpdate | null = null

export const appUpdateReady: Readable<boolean> = ready
export const applyAppUpdate = () => update?.apply()

export function startAppUpdate(): void {
  if (!('serviceWorker' in navigator)) return
  // 등록하지 못해도 온라인에서는 그대로 쓸 수 있다.
  watchForUpdate(navigator.serviceWorker, () => window.location.reload(), ready).then(
    (value) => (update = value),
    () => {},
  )
}
