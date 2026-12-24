// 서비스 워커 등록과 새 버전 적용. 사용자가 누르기 전에는 새 버전으로 바꾸지 않는다.
import type { Readable } from './state/types.ts'
import { createValue } from './state/value.ts'

interface AppUpdate {
  ready: Readable<boolean>
  apply(): void
  /** 눌러 둔 적용을 그만둔다. */
  cancel(): void
}

export async function watchForUpdate(container: ServiceWorkerContainer, reload: () => void, ready = createValue(false)): Promise<AppUpdate> {
  const registration = await container.register('/sw.js', { updateViaCache: 'none' })
  let { controller } = container
  let applying = false

  // 처음 설치할 때는 지금 화면이 이미 최신이다.
  const announce = () => controller && ready.set(true)
  const watch = (installing: ServiceWorker | null) => {
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') announce()
    })
  }
  if (registration.waiting) announce()
  // 설치 도중 새로고침하면 updatefound가 다시 오지 않는다. 이미 설치 중인 것도 끝나면 알리게 지켜본다.
  watch(registration.installing)
  registration.addEventListener('updatefound', () => watch(registration.installing))
  container.addEventListener('controllerchange', () => {
    if (applying) reload()
    // 다른 탭에서 적용한 경우에는 이 탭을 다시 열지 않고 알리기만 한다.
    else announce()
    controller = container.controller
  })
  return {
    ready,
    apply() {
      // 기다리는 것이 없으면 다른 탭이 이미 적용해 이 탭만 옛 버전이다.
      if (!registration.waiting) return reload()
      applying = true
      registration.waiting.postMessage('skip-waiting')
    },
    cancel() {
      applying = false
    },
  }
}

const ready = createValue(false)
let update: AppUpdate | null = null

export const appUpdateReady: Readable<boolean> = ready
export const applyAppUpdate = () => update?.apply()
export const cancelAppUpdate = () => update?.cancel()

export function startAppUpdate(): void {
  if (!('serviceWorker' in navigator)) return
  // 등록하지 못해도 온라인에서는 그대로 쓸 수 있다.
  watchForUpdate(navigator.serviceWorker, () => window.location.reload(), ready).then(
    (value) => (update = value),
    () => {},
  )
}
