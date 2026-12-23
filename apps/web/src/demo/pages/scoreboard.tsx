import { useState } from 'react'
import { winnersOf } from '@scoreboard/vision/testing'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { ScoreboardScreen } from '../../screens/scoreboard/ScoreboardScreen.tsx'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const LONG = 'BbPPTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpPBBBBPPBPBPTBPPBBPBBBPPPBPBPPBTBBBPBPPB'
type Options = Parameters<typeof fakeServices>[0]

const show = (options: Options) => () => (
  <ServicesContext value={fakeServices(options).services}><ToastProvider><ScoreboardScreen /></ToastProvider></ServicesContext>
)
/** 확인 요청이 열린 모습. 상태 목록에서 눌러도 열리게 주소에 &review=1이 없으면 붙인다. */
const review = (options: Options) => () => <Review options={options} />
function Review({ options }: { options: Options }) {
  const [screen] = useState(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('review', '1')
    window.history.replaceState(null, '', url)
    return show(options)
  })
  return screen()
}

const shoes = [shoeOf(LONG)]
const MINE = 'BPPPBPPPPPBP'
const mine = [shoeOf(MINE)]
const held = (holdReason: FakeSession['holdReason'], codes: string[] = [], shouldRealign = false): Partial<FakeSession> => ({
  state: 'hold',
  holdReason,
  candidates: codes.map(winnersOf),
  shouldRealign,
})
const mismatch = held('mismatch', ['BPBPBPPPPPBP'])

export const demo: Demo = {
  path: 'scoreboard',
  title: '기록판',
  states: {
    normal: show({ shoes }),
    empty: show({}),
    loading: show({ recorder: { status: 'loading', shoe: null } }),
    sample: show({ shoes: mine }),
    saveFailed: show({ shoes, device: { saveState: 'failed' } }),
    readOnly: show({ shoes, device: { isWriter: false } }),
    leftHanded: show({ shoes, settings: { leftHanded: true, markStyle: 'hanzi' } }),
    english: show({ shoes, settings: { locale: 'en' } }),
    chinese: show({ shoes, settings: { locale: 'zh-Hans', markStyle: 'hanzi' } }),
    phone: show({ shoes, device: { canCapture: false, canFloat: false, platform: 'mobile-web' } }),
    firstVisit: show({ settings: { onboardingAcceptedAt: undefined } as never }),
    tracking: show({ shoes, capture: { state: 'tracking' } }),
    androidPaused: show({ shoes, android: {}, capture: { state: 'tracking', isCovered: true } }),
    androidPausedEnglish: show({ shoes, android: {}, settings: { locale: 'en' }, capture: { state: 'tracking', isCovered: true } }),
    androidPausedChinese: show({ shoes, android: {}, settings: { locale: 'zh-Hans', markStyle: 'hanzi' }, capture: { state: 'tracking', isCovered: true } }),
    hold: show({ shoes: mine, capture: mismatch }),
    lost: show({ shoes, capture: { state: 'lost', lostReason: 'user' } }),
    holdPanel: review({ shoes: mine, capture: mismatch }),
    holdCandidates: review({ shoes: mine, capture: held('ambiguous', [`${MINE}TTPT`, `${MINE}TPTT`]) }),
    holdMany: review({ shoes, capture: held('gap-too-large', [`${LONG.replace(/[bp]/g, '').replaceAll('BBP', 'BPP')}BPPBBPTBPPBB`], true) }),
    holdUnreadable: review({ shoes: mine, capture: held('low-confidence') }),
    androidUnreadable: review({ shoes: mine, android: {}, capture: held('low-confidence') }),
    androidUnreadableEnglish: review({ shoes: mine, android: {}, settings: { locale: 'en' }, capture: held('low-confidence') }),
    androidUnreadableChinese: review({ shoes: mine, android: {}, settings: { locale: 'zh-Hans', markStyle: 'hanzi' }, capture: held('low-confidence') }),
    holdEmpty: review({ capture: held('gap-too-large', [MINE]) }),
    holdEnglish: review({ shoes: mine, capture: mismatch, settings: { locale: 'en' } }),
    holdChinese: review({ shoes: mine, capture: held('gap-too-large', [`${MINE}BBPPT`]), settings: { locale: 'zh-Hans', markStyle: 'hanzi' } }),
  },
}
