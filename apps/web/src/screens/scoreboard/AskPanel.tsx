import { useId, useState } from 'react'
import type { AskRoad, MainWinner } from '@scoreboard/core'
import { AskRoadRows } from '../../components/AskRoadRows.tsx'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'

const isEmpty = ({ banker, player }: AskRoad) => [...Object.values(banker), ...Object.values(player)].every((color) => color === null)

export function AskPanel({ ask, onPreview }: { ask: AskRoad; onPreview: (winner: MainWinner | null) => void }) {
  const { t } = useI18n()
  const [helping, setHelping] = useState(false)
  const id = useId()
  return (
    <section className="ask-panel" aria-labelledby={id}>
      <header>
        <h2 id={id}>{t.common.ask.title}</h2>
        {isEmpty(ask) && <p className="muted">{t.common.ask.notYet}</p>}
        <button type="button" className="icon-button" aria-label={t.board.help.open} onClick={() => setHelping(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 16.5v.01" />
            <circle cx="12" cy="12" r="9" />
          </svg>
        </button>
      </header>
      <AskRoadRows ask={ask} onPreview={onPreview} />
      {helping && (
        <Dialog title={t.board.help.title} onClose={() => setHelping(false)}>
          <p>{t.board.help.meaning}</p>
          <p>{t.board.help.ask}</p>
          <p className="muted">{t.board.help.askNotice}</p>
          <Link to="/about">{t.board.help.more}</Link>
        </Dialog>
      )}
    </section>
  )
}
