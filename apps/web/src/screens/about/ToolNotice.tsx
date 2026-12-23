import { useId } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { HelpLine } from './HelpLine.tsx'
import { HELP_LINES } from './helpLines.ts'

export function ToolNotice() {
  const { t } = useI18n()
  const id = useId()
  return (
    <section className="panel about-section about-notice" aria-labelledby={id}>
      <h2 id={id}>{t.about.notice.title}</h2>
      <p>
        <strong>{t.about.notice.toolNotice}</strong>
      </p>
      <p>{t.about.notice.past}</p>
      <HelpLine lines={HELP_LINES} />
    </section>
  )
}
