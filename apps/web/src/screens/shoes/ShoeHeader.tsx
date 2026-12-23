import { useState } from 'react'
import type { FormEvent } from 'react'
import { buildShoeStats, MAX_TITLE_LENGTH } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'

export function ShoeHeader({ shoe, canEdit }: { shoe: Shoe; canEdit: boolean }) {
  const { t, format, dateTime, shoeName } = useI18n()
  const { shoes } = useServices()
  const [draft, setDraft] = useState(shoe.title)
  const [shownTitle, setShownTitle] = useState(shoe.title)
  const [status, setStatus] = useState<'idle' | 'saved' | 'failed'>('idle')
  if (shownTitle !== shoe.title) {
    setShownTitle(shoe.title)
    setDraft(shoe.title)
  }
  const stats = buildShoeStats(shoe.rounds)
  const counts = [
    [t.common.winner.banker, stats.bankerCount],
    [t.common.winner.player, stats.playerCount],
    [t.common.winner.tie, stats.tieCount],
    [t.common.pair.banker, stats.bankerPairCount],
    [t.common.pair.player, stats.playerPairCount],
  ] as const

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setStatus('idle')
    try {
      await shoes.rename(shoe.id, draft.trim())
      setDraft(draft.trim())
      setStatus('saved')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <section className="shoe-header panel">
      <div className="shoe-heading">
        <h2>{shoeName(shoe)}</h2>
        <p className="muted">
          <span>{format(t.shoes.detail.startedAt, { time: dateTime(shoe.startedAt) })}</span>
          <span>{format(t.shoes.rounds, { count: stats.roundCount })}</span>
          {shoe.status === 'active' && <span className="shoe-badge">{t.shoes.recording}</span>}
          {shoe.conflictOf && <span className="shoe-badge shoe-badge-warn">{t.shoes.conflict}</span>}
        </p>
      </div>
      <dl className="shoe-stats" aria-label={t.shoes.detail.counts}>
        {counts.map(([label, count]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
      <form className="shoe-rename" onSubmit={(event) => void submit(event)}>
        <label>
          {t.shoes.detail.nameLabel}
          <input
            value={draft}
            maxLength={MAX_TITLE_LENGTH}
            disabled={!canEdit}
            onChange={(event) => {
              setDraft(event.target.value)
              setStatus('idle')
            }}
          />
        </label>
        <button type="submit" className="button" disabled={!canEdit}>
          {t.shoes.detail.saveName}
        </button>
      </form>
      <p className={status === 'failed' ? 'shoe-status shoe-error' : 'shoe-status'} role="status">
        {status === 'saved' ? t.shoes.detail.nameSaved : status === 'failed' ? t.shoes.actionError : ''}
      </p>
    </section>
  )
}
