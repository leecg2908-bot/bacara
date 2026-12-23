import { useI18n } from '../../i18n/useI18n.ts'
import type { HelpLineEntry } from './helpLines.ts'

export function HelpLine({ lines }: { lines: readonly HelpLineEntry[] }) {
  const { t, format } = useI18n()
  return (
    <>
      <h3>{t.about.notice.helpTitle}</h3>
      <p>{t.about.notice.help}</p>
      {lines.length > 0 && (
        <ul className="about-help">
          {lines.map((line) => (
            <li key={line.url}>
              <a href={line.url} target="_blank" rel="noopener noreferrer">
                {format(t.about.notice.newWindow, { name: line.name })}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
