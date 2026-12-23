import { memo } from 'react'
import { buildShoeStats } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'
import { MiniBigRoad } from './MiniBigRoad.tsx'

interface ShoeRowProps {
  shoe: Shoe
  index: number
  total: number
  height: number
  canDelete: boolean
  onDelete: (shoe: Shoe) => void
  onFocus: (id: string) => void
}

export const ShoeRow = memo(function ShoeRow({ shoe, index, total, height, canDelete, onDelete, onFocus }: ShoeRowProps) {
  const { t, format, dateTime, shoeName } = useI18n()
  const stats = buildShoeStats(shoe.rounds)
  const name = shoeName(shoe)
  return (
    <li className="shoe-row" data-shoe={shoe.id} style={{ height, top: index * height }} aria-setsize={total} aria-posinset={index + 1} onFocus={() => onFocus(shoe.id)}>
      <div className="shoe-card">
        <div className="shoe-info">
          {/* 링크 하나를 카드 전체로 넓힌다. 삭제 버튼은 그 위에 둔다. */}
          <Link to={`/shoes/${encodeURIComponent(shoe.id)}`} className="shoe-link">
            {name}
          </Link>
          <p className="shoe-meta muted">
            <span>{dateTime(shoe.startedAt)}</span>
            <span>{format(t.shoes.rounds, { count: stats.roundCount })}</span>
            {shoe.status === 'active' && <span className="shoe-badge">{t.shoes.recording}</span>}
            {shoe.conflictOf && <span className="shoe-badge shoe-badge-warn">{t.shoes.conflict}</span>}
          </p>
          <p className="shoe-counts">
            <span>{`${t.common.winner.banker} ${stats.bankerCount}`}</span>
            <span>{`${t.common.winner.player} ${stats.playerCount}`}</span>
            <span>{`${t.common.winner.tie} ${stats.tieCount}`}</span>
          </p>
        </div>
        <MiniBigRoad rounds={shoe.rounds} />
        <button type="button" className="button button-danger shoe-delete" disabled={!canDelete} aria-label={format(t.shoes.list.deleteNamed, { name })} onClick={() => onDelete(shoe)}>
          {t.shoes.list.delete}
        </button>
      </div>
    </li>
  )
})
