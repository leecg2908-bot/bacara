import { lazy, Suspense, useId } from 'react'
import baseLicense from '../../../../../LICENSES/nine-road-baccarat-lab.txt?raw'
import chineseFontLicense from '../../../../../LICENSES/noto-sans-sc.txt?raw'
import koreanFontLicense from '../../../../../LICENSES/pretendard.txt?raw'
import reactLicense from '../../../../../LICENSES/react.txt?raw'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { License } from './License.tsx'

// 앱에만 들어가는 라이브러리의 원문은 앱에서만 불러온다.
const AndroidLicenses = lazy(() => import('./AndroidLicenses.tsx').then((module) => ({ default: module.AndroidLicenses })))

export function OpenSource() {
  const { t } = useI18n()
  const { android } = useServices()
  const id = useId()
  return (
    <section className="panel about-section" aria-labelledby={id}>
      <h2 id={id}>{t.about.license.title}</h2>
      <p className="muted">{t.about.license.intro}</p>
      <License name="nine-road-baccarat-lab (MIT)" use="base" text={baseLicense} />
      <License name="Pretendard (OFL-1.1)" use="koreanFont" text={koreanFontLicense} />
      <License name="Noto Sans SC (OFL-1.1)" use="chineseFont" text={chineseFontLicense} />
      <License name="React (react, react-dom, scheduler) (MIT)" use="library" text={reactLicense} />
      {android && (
        <Suspense fallback={<p className="muted">{t.common.loading}</p>}>
          <AndroidLicenses />
        </Suspense>
      )}
    </section>
  )
}
