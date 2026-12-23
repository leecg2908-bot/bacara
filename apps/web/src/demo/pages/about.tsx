import { ServicesContext } from '../../app/ServicesContext.ts'
import { AboutScreen } from '../../screens/about/AboutScreen.tsx'
import type { AboutDocument } from '../../screens/about/AboutScreen.tsx'
import { fakeServices } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const korean = fakeServices().services
const chinese = fakeServices({ settings: { locale: 'zh-Hans', markStyle: 'hanzi' } }).services
const android = fakeServices({ android: {} }).services
const english = fakeServices({ settings: { locale: 'en' } }).services

const show = (document: AboutDocument, services = korean) => () => (
  <ServicesContext value={services}>
    <AboutScreen document={document} />
  </ServicesContext>
)

export const demo: Demo = {
  path: 'about',
  title: '안내와 약관',
  states: { normal: show('guide'), terms: show('terms'), privacy: show('privacy'), english: show('guide', english), chinese: show('guide', chinese), android: show('guide', android) },
}
