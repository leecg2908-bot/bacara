import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { ScoreboardScreen } from '../../screens/scoreboard/ScoreboardScreen.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const LONG = 'BbPPTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpPBBBBPPBPBPTBPPBBPBBBPPPBPBPPBTBBBPBPPB'
const show = (options: Parameters<typeof fakeServices>[0]) => () => (
  <ServicesContext value={fakeServices(options).services}><ToastProvider><ScoreboardScreen /></ToastProvider></ServicesContext>
)
const shoes = [shoeOf(LONG)]

export const demo: Demo = {
  path: 'scoreboard',
  title: '기록판',
  states: {
    normal: show({ shoes }),
    empty: show({}),
    loading: show({ recorder: { status: 'loading', shoe: null } }),
    sample: show({ shoes: [shoeOf('BPPPBPPPPPBP')] }),
    saveFailed: show({ shoes, device: { saveState: 'failed' } }),
    readOnly: show({ shoes, device: { isWriter: false } }),
    leftHanded: show({ shoes, settings: { leftHanded: true, markStyle: 'hanzi' } }),
    english: show({ shoes, settings: { locale: 'en' } }),
    chinese: show({ shoes, settings: { locale: 'zh-Hans', markStyle: 'hanzi' } }),
    firstVisit: show({ settings: { onboardingAcceptedAt: undefined } as never }),
  },
}
