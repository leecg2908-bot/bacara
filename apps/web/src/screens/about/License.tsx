import { useI18n } from '../../i18n/useI18n.ts'

interface LicenseProps {
  name: string
  use: 'base' | 'koreanFont' | 'chineseFont' | 'library' | 'androidShell' | 'androidLibrary'
  text: string
}

export function License({ name, use, text }: LicenseProps) {
  const { t } = useI18n()
  return (
    <details className="about-license">
      <summary>
        <span>{name}</span>
        <span className="about-license-use">{t.about.license[use]}</span>
      </summary>
      <pre lang="en">{text}</pre>
    </details>
  )
}
