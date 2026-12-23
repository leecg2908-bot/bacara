import { useState } from 'react'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { Calibration } from '@scoreboard/vision'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { SettingsScreen } from '../../screens/settings/SettingsScreen.tsx'
import { fakeServices, shoeOf, type FakeAndroid } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const HOUR = 3_600_000
const LAST = new Date(2026, 11, 23, 14, 5).getTime()
const shoes = [shoeOf('BPPBT'), shoeOf('PPB', { id: '00000000-0000-4000-8000-000000000002', status: 'closed' })]

/** 저장소가 남기는 가장 많은 수. 하나는 앱에서 빠진 프로필이다. */
const SIZES = [[1600, 900], [1280, 720], [592, 1280], [3440, 1440], [1440, 900], [1024, 1366], [1920, 1080], [2560, 1440], [1366, 768], [800, 600]] as const
const many = SIZES.map(([width, height], index): Calibration => ({
  id: `saved-${index}`,
  profileId: index === 2 ? 'removed-live-casino-profile' : (SCREEN_PROFILES[0]?.id ?? ''),
  region: { x: 0.2, y: 0.6, width: 0.5, height: 0.25 },
  sourceSize: { width, height },
  savedAt: LAST - index * 31 * HOUR,
}))

/** 상태를 바꾸면 페이지를 새로 열기 때문에 진동 기능을 덮어써도 남지 않는다. */
function SettingsDemo({ vibrates = true, calibrations = many.slice(0, 1), android }: { vibrates?: boolean; calibrations?: Calibration[]; android?: FakeAndroid }) {
  const [services] = useState(() => {
    Object.defineProperty(navigator, 'vibrate', { value: vibrates ? () => true : undefined, configurable: true })
    return fakeServices({ shoes, calibrations, android }).services
  })
  return (
    <ServicesContext value={services}>
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>
    </ServicesContext>
  )
}

export const demo: Demo = {
  path: 'settings',
  title: '설정',
  states: {
    normal: () => <SettingsDemo />,
    noVibration: () => <SettingsDemo vibrates={false} />,
    noAreas: () => <SettingsDemo calibrations={[]} />,
    android: () => <SettingsDemo android={{}} />,
    manyAreas: () => <SettingsDemo calibrations={many} />,
  },
}
