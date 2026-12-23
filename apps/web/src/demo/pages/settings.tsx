import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { SettingsScreen } from '../../screens/settings/SettingsScreen.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const services = () => fakeServices({ shoes: [shoeOf('BPPBT'), shoeOf('PPB', { id: '00000000-0000-4000-8000-000000000002', status: 'closed' })] }).services

/** 상태를 바꾸면 페이지를 새로 열기 때문에 진동 기능을 덮어써도 남지 않는다. */
function show(vibrate: (() => boolean) | undefined) {
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  const value = services()
  return () => (
    <ServicesContext value={value}>
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>
    </ServicesContext>
  )
}

let normal: ReturnType<typeof show> | undefined
let noVibration: ReturnType<typeof show> | undefined

export const demo: Demo = {
  path: 'settings',
  title: '설정',
  states: {
    normal: () => (normal ??= show(() => true))(),
    noVibration: () => (noVibration ??= show(undefined))(),
  },
}
