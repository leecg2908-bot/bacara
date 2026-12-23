import { useId } from 'react'
import baseLicense from '../../../../../LICENSES/nine-road-baccarat-lab.txt?raw'
import chineseFontLicense from '../../../../../LICENSES/noto-sans-sc.txt?raw'
import koreanFontLicense from '../../../../../LICENSES/pretendard.txt?raw'
import reactLicense from '../../../../../LICENSES/react.txt?raw'
import { useI18n } from '../../i18n/useI18n.ts'

const ITEMS = [
  { name: 'nine-road-baccarat-lab', license: 'MIT', use: 'base', text: baseLicense },
  { name: 'Pretendard', license: 'OFL-1.1', use: 'koreanFont', text: koreanFontLicense },
  { name: 'Noto Sans SC', license: 'OFL-1.1', use: 'chineseFont', text: chineseFontLicense },
  { name: 'React (react, react-dom, scheduler)', license: 'MIT', use: 'library', text: reactLicense },
] as const

export function OpenSource() {
  const { t } = useI18n()
  const id = useId()
  return (
    <section className="panel about-section" aria-labelledby={id}>
      <h2 id={id}>{t.about.license.title}</h2>
      <p className="muted">{t.about.license.intro}</p>
      {ITEMS.map((item) => (
        <details key={item.name} className="about-license">
          <summary>
            <span>
              {item.name} ({item.license})
            </span>
            <span className="about-license-use">{t.about.license[item.use]}</span>
          </summary>
          <pre lang="en">{item.text}</pre>
        </details>
      ))}
    </section>
  )
}
