// 떠 있는 창은 자기 상자의 크기를 따라 줄어들므로(컨테이너 쿼리) 같은 크기의 상자에 그리면 실제 창과 같다.
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { MAX_ROUNDS } from '@scoreboard/core'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { AndroidWindow } from '../../floating/AndroidWindow.tsx'
import { useFloating } from '../../floating/FloatingContext.ts'
import { FloatingProvider } from '../../floating/FloatingProvider.tsx'
import { FloatingWindow } from '../../floating/FloatingWindow.tsx'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

type Options = NonNullable<Parameters<typeof fakeServices>[0]>

type Session = NonNullable<Options['capture']>

const DEFAULT = { width: 320, height: 240 }
const MINIMUM = { width: 260, height: 180 }
/** 화면이 좁은 휴대폰에서 줄어드는 안드로이드 창. 창의 크기는 사용자가 바꿀 수 없다. */
const NARROW = { width: 300, height: 240 }
const shoes = [shoeOf('BbPPTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpP')]

const tracking: Options = { shoes, capture: { state: 'tracking' } }
const hold: Options = { shoes, capture: { state: 'hold', holdReason: 'mismatch' } }
const calibrating: Options = { shoes, capture: { state: 'calibrating' } }
const syncing: Options = { shoes, capture: { state: 'syncing' } }
const lost: Options = { shoes, capture: { state: 'lost', lostReason: 'user' } }
const saveFailed: Options = { shoes, device: { saveState: 'failed' } }
const readOnly: Options = { shoes, device: { isWriter: false } }
const empty: Options = {}
/** 결과를 누르면 더 기록할 수 없는 이유가 보인다. */
const full: Options = { shoes: [shoeOf('B'.repeat(MAX_ROUNDS))] }

/** 안드로이드에서 자동 기록을 시작하기까지 */
const REGION = { x: 0.1, y: 0.5, width: 0.8, height: 0.2 }
const SCREEN: Session = { sourceSize: { width: 1080, height: 2400 }, region: REGION }
const ROUNDS = 'BPPTBBPBPPPPPBTTBBPBPPBBBPBPPPPPPPBBPBTPPBBPPB'
const readOf = (code: string): Session => {
  const [profile] = SCREEN_PROFILES
  if (!profile) throw new Error('화면 프로필이 없습니다.')
  return { ...SCREEN, state: 'syncing', board: look(winnersOf(code), profile), candidates: [winnersOf(code)], relation: 'continues' }
}
const read = readOf(ROUNDS)
const android = (capture: Session): Options => ({ shoes, capture, android: { isFloating: true } })
const covered = android({ ...SCREEN, state: 'tracking', isCovered: true })
const notCovered = android({ ...SCREEN, state: 'tracking' })
const androidHold = android({ ...SCREEN, state: 'hold', holdReason: 'mismatch', isCovered: true })
const setups = {
  waiting: { state: 'calibrating' },
  black: { ...SCREEN, state: 'calibrating', isBlack: true },
  searching: { ...SCREEN, state: 'calibrating' },
  hidden: { ...SCREEN, state: 'calibrating', isCovered: true },
  scrolled: { ...SCREEN, state: 'calibrating', problem: 'scrolled' },
  tooManyTies: { ...SCREEN, state: 'calibrating', problem: 'too-many-ties' },
  noMatch: { ...SCREEN, state: 'syncing', problem: 'no-match' },
  ready: read,
  differs: { ...read, relation: 'differs' },
  ambiguous: { ...read, candidates: [winnersOf(ROUNDS), winnersOf(`${ROUNDS}T`)] },
  unsure: { ...read, board: read.board && { ...read.board, minConfidence: 0.3 } },
} satisfies Record<string, Session>
const everySetup = Object.values(setups).map(android)
const CLOSE = '.float-header button:last-child'
const START = '.float-ready button'
const everyAndroid = [covered, notCovered, androidHold, ...everySetup]

const korean = { locale: 'ko' } as const
const english = { locale: 'en' } as const
const chinese = { locale: 'zh-Hans' } as const

function Page({ locale, press, children }: { locale: string; press?: string; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.lang = locale
    if (locale === 'zh-Hans') void import('@fontsource-variable/noto-sans-sc/index.css')
  }, [locale])
  useEffect(() => {
    if (!press) return
    const timer = setTimeout(() => document.querySelectorAll<HTMLElement>(press).forEach((button) => button.click()), 0)
    return () => clearTimeout(timer)
  }, [press])
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: 16 }}>{children}</div>
}

interface ShowOptions {
  sizes?: (typeof DEFAULT)[]
  settings?: NonNullable<Options['settings']> & { locale: string }
  /** 그린 뒤에 스스로 누를 버튼의 선택자 */
  press?: string
}

function show(states: Options[], { sizes = states[0]?.android ? [DEFAULT, NARROW] : [DEFAULT, MINIMUM], settings = korean, press }: ShowOptions = {}) {
  const boxes = states.flatMap((options) => sizes.map((size) => ({ size, services: fakeServices({ ...options, settings }).services })))
  // 시작하지 못한 이유 가운데 가장 길다.
  for (const { services } of boxes) services.capture.confirmBoard = async () => ({ reason: 'round-limit-exceeded', limit: MAX_ROUNDS })
  return () => (
    <Page locale={settings.locale} press={press}>
      {boxes.map(({ size, services }, index) => (
        <div key={index} data-box={`${size.width}x${size.height}`} style={{ position: 'relative', outline: '1px solid var(--line)', ...size }}>
          <ServicesContext value={services}>
            {services.android ? <AndroidWindow /> : <FloatingWindow />}
          </ServicesContext>
        </div>
      ))}
    </Page>
  )
}

/** 진짜 창을 연다. 지원하는 브라우저에서만 열린다. */
function RealWindow() {
  const { isOpen, open, close } = useFloating()
  return (
    <button type="button" className="button button-primary" onClick={isOpen ? close : open}>
      {isOpen ? '떠 있는 창 닫기' : '떠 있는 창 열기'}
    </button>
  )
}
const realServices = fakeServices(hold).services
const everyState = [tracking, hold, calibrating, syncing, lost, saveFailed, readOnly, empty, full]

export const demo: Demo = {
  path: 'floating-window',
  title: '떠 있는 창',
  states: {
    normal: show([tracking], { sizes: [DEFAULT] }),
    minimum: show([tracking], { sizes: [MINIMUM] }),
    hold: show([hold]),
    settingUp: show([calibrating, syncing]),
    lost: show([lost]),
    saveFailed: show([saveFailed]),
    readOnly: show([readOnly]),
    empty: show([empty]),
    full: show([full]),
    leftHanded: show([tracking], { settings: { ...korean, leftHanded: true, markStyle: 'hanzi' } }),
    // 문구 길이가 언어마다 다르므로 모든 상태를 본다.
    english: show(everyState, { settings: english }),
    chinese: show(everyState, { settings: chinese }),
    // 안드로이드
    overlap: show([covered]),
    noOverlap: show([notCovered]),
    overlapHold: show([androidHold]),
    setup: show(everySetup),
    confirmClose: show([notCovered], { press: CLOSE }),
    refused: show([android(read)], { press: START }),
    handPlaced: show([android({ ...SCREEN, state: 'calibrating', problem: 'unreadable', isHandPlaced: true })]),
    androidEnglish: show(everyAndroid, { settings: english }),
    androidEnglishClose: show([notCovered], { settings: english, press: CLOSE }),
    androidEnglishRefused: show([android(read)], { settings: english, press: START }),
    androidChinese: show(everyAndroid, { settings: chinese }),
    androidChineseClose: show([notCovered], { settings: chinese, press: CLOSE }),
    androidChineseRefused: show([android(read)], { settings: chinese, press: START }),
    window: () => (
      <ServicesContext value={realServices}>
        <ToastProvider>
          <FloatingProvider>
            <Page locale="ko">
              <RealWindow />
            </Page>
          </FloatingProvider>
        </ToastProvider>
      </ServicesContext>
    ),
  },
}
