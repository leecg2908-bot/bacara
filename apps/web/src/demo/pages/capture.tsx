import { useState } from 'react'
import { SCREEN_PROFILES, connectScreen } from '@scoreboard/vision'
import type { ScreenProfile } from '@scoreboard/vision'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { CaptureScreen } from '../../screens/capture/CaptureScreen.tsx'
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
}

function CaptureDemo({ create }: { create: () => Options }) {
  const [services] = useState(() => fakeServices(create()).services)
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
  states: Object.fromEntries(Object.entries(states).map(([name, create]) => [name, () => <CaptureDemo key={name} create={create} />])),
}
