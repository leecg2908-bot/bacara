import { useId } from 'react'
import type { MouseEvent } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { LEGAL } from './legal/index.ts'

export function LegalDocument({ kind }: { kind: 'terms' | 'privacy' }) {
  const { t, locale, format } = useI18n()
  const words = t.about.legal
  const { status, effectiveDate, sections } = LEGAL[locale][kind]
  const id = useId()

  // 주소에 #을 남기면 기록이 쌓여 뒤로 버튼이 어긋나므로 직접 옮긴다.
  const jump = (event: MouseEvent, target: string) => {
    event.preventDefault()
    const heading = document.getElementById(target)
    heading?.scrollIntoView?.({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }

  return (
    <article className="panel about-section about-legal" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.about.tabs[kind]}</h2>
      {status === 'draft' && (
        <div className="about-draft">
          <p>
            <strong>{words.draft}</strong>
          </p>
          <p>{words.draftBody}</p>
        </div>
      )}
      <p className="muted">{format(words.effective, { date: effectiveDate ?? words.undecided })}</p>
      <nav aria-label={words.contents}>
        <ul className="about-toc">
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${id}-${section.id}`} onClick={(event) => jump(event, `${id}-${section.id}`)}>
                {section.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {sections.map((section) => (
        <section key={section.id} className="about-clause">
          <h3 id={`${id}-${section.id}`} tabIndex={-1}>
            {section.title}
          </h3>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </article>
  )
}
