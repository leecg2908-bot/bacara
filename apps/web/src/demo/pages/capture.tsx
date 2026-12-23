import { useEffect, useState } from 'react'
import { SCREEN_PROFILES, connectScreen } from '@scoreboard/vision'
import type { ScreenProfile } from '@scoreboard/vision'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { CaptureScreen } from '../../screens/capture/CaptureScreen.tsx'
import type { Services } from '../../state/types.ts'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices, roundsOf, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'
import { sampleScreen } from '../sampleScreen.ts'

type Options = NonNullable<Parameters<typeof fakeServices>[0]>

const SHOE = 'BbPPTBBPpBPPPPpBTBBPBPPBBB'
/** 타이 두 번이 어느 판 뒤에 나왔는지 화면만으로는 정할 수 없다. */
const TWO_ORDERS = 'BbPPTBBPpBPPPPpBTTBBPBPPBBB'
const profile = SCREEN_PROFILES[0] as ScreenProfile
const profileId = profile.id

/** 그린 화면을 진짜 판독기로 읽은 상태. mine은 지금 슈에 이미 있는 판이다. */
function reading(state: 'calibrating' | 'syncing', { shown = SHOE, mine = '', settings = {} }: { shown?: string; mine?: string; settings?: Options['settings'] } = {}): Options {
  const sample = sampleScreen(shown)
  return { shoes: mine ? [shoeOf(mine)] : [], settings, capture: { state, profileId, ...sample, ...connectScreen(sample.board, roundsOf(mine), profile) } }
}

function unsure(): Options {
  const options = reading('syncing')
  const { board } = options.capture as FakeSession
  const cells = board?.cells.map((cell, index) => (index % 6 === 3 ? { ...cell, confidence: 0.3 } : cell)) ?? []
  return { ...options, capture: { ...options.capture, board: board && { ...board, cells, minConfidence: 0.3 } } }
}

const PHONE = { width: 1080, height: 2400 }
/** 안드로이드에서 자동 기록을 하다가 앱을 연 모습. 앱이 화면을 다 가려 읽지 않는다. */
const phoneTracking = (settings: Options['settings'] = {}): Options => ({
  android: {},
  shoes: [shoeOf(SHOE)],
  settings,
  capture: { state: 'tracking', profileId, sourceSize: PHONE, isCovered: true },
})

const states: Record<string, () => Options> = {
  pick: () => ({}),
  unsupported: () => ({ device: { canCapture: false, canFloat: false, platform: 'mobile-web' } }),
  black: () => ({ capture: { state: 'calibrating', profileId, isBlack: true } }),
  profileOff: () => ({ profiles: [{ ...profile, enabled: false }] }),
  lost: () => ({ capture: { state: 'lost', lostReason: 'user', profileId } }),
  placing: () => reading('calibrating'),
  lowConfidence: unsure,
  twoOrders: () => reading('syncing', { shown: TWO_ORDERS }),
  differs: () => reading('syncing', { mine: 'PPBP' }),
  active: () => ({ shoes: [shoeOf(SHOE)], capture: { state: 'tracking', profileId } }),
  english: () => reading('syncing', { shown: TWO_ORDERS, mine: 'PPBP', settings: { locale: 'en' } }),
  chinese: () => reading('syncing', { shown: TWO_ORDERS, mine: 'PPBP', settings: { locale: 'zh-Hans' } }),
  androidPermission: () => ({ android: { canOverlay: false } }),
  androidPermissionEnglish: () => ({ android: { canOverlay: false }, settings: { locale: 'en' } }),
  androidPermissionChinese: () => ({ android: { canOverlay: false }, settings: { locale: 'zh-Hans' } }),
  androidPick: () => ({ android: {} }),
  androidPickEnglish: () => ({ android: {}, settings: { locale: 'en' } }),
  androidPickChinese: () => ({ android: {}, settings: { locale: 'zh-Hans' } }),
  androidLive: () => ({ android: {}, capture: { state: 'calibrating', profileId, sourceSize: PHONE, isCovered: true } }),
  androidLiveEnglish: () => ({ android: {}, settings: { locale: 'en' }, capture: { state: 'calibrating', profileId } }),
  androidLiveChinese: () => ({ android: {}, settings: { locale: 'zh-Hans' }, capture: { state: 'calibrating', profileId } }),
  androidPlacing: () => ({ ...reading('calibrating'), android: {} }),
  androidPlacingCovered: () => {
    const options = reading('calibrating')
    return { ...options, android: {}, capture: { ...options.capture, isCovered: true } }
  },
  androidLocked: () => ({ android: {}, capture: { state: 'lost', lostReason: 'locked', profileId } }),
  androidActive: phoneTracking,
  androidActiveEnglish: () => phoneTracking({ locale: 'en' }),
  androidActiveChinese: () => phoneTracking({ locale: 'zh-Hans' }),
}

/** 권한 설정에 다녀왔지만 켜지 않은 모습 */
function RefusedDemo({ locale }: { locale: 'ko' | 'en' | 'zh-Hans' }) {
  const [services] = useState(() => {
    const { services } = fakeServices({ android: { canOverlay: false }, settings: { locale } })
    if (services.android) services.android.allowOverlay = () => {}
    return services
  })
  useEffect(() => document.querySelector<HTMLButtonElement>('.capture-actions .button-primary')?.click(), [])
  return <ShowCapture services={services} />
}

function CaptureDemo({ create }: { create: () => Options }) {
  const [services] = useState(() => fakeServices(create()).services)
  return <ShowCapture services={services} />
}

function ShowCapture({ services }: { services: Services }) {
  return (
    <ServicesContext value={services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>
  )
}

export const demo: Demo = {
  path: 'capture',
  title: '화면 연결',
  states: {
    ...Object.fromEntries(Object.entries(states).map(([name, create]) => [name, () => <CaptureDemo key={name} create={create} />])),
    androidRefused: () => <RefusedDemo key="ko" locale="ko" />,
    androidRefusedEnglish: () => <RefusedDemo key="en" locale="en" />,
    androidRefusedChinese: () => <RefusedDemo key="zh-Hans" locale="zh-Hans" />,
  },
}
