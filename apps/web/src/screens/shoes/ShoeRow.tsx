import { memo } from 'react'
import type { ReactNode, Ref } from 'react'
import { MAX_ROUNDS, buildShoeStats } from '@scoreboard/core'
import type { Round, Shoe, ShoeStats } from '@scoreboard/core'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'
import { MiniBigRoad } from './MiniBigRoad.tsx'

interface ShoeRowProps {
  shoe: Shoe
  index: number
  total: number
  height: number
  canDelete: boolean
  onDelete: (shoe: Shoe, isKeyboard: boolean) => void
  onFocus: (id: string) => void
}

export const ShoeRow = memo(function ShoeRow({ shoe, index, total, height, canDelete, onDelete, onFocus }: ShoeRowProps) {
  const { t, format, shoeName } = useI18n()
  const name = shoeName(shoe)
  return (
    <li className="shoe-row" data-shoe={shoe.id} style={{ height, top: index * height }} aria-setsize={total} aria-posinset={index + 1} onFocus={() => onFocus(shoe.id)}>
      <ShoeCard
        name={
          // 링크 하나를 카드 전체로 넓힌다. 삭제 버튼은 그 위에 둔다.
          <Link to={`/shoes/${encodeURIComponent(shoe.id)}`} className="shoe-link">
            {name}
          </Link>
        }
        startedAt={shoe.startedAt}
        rounds={shoe.rounds}
        stats={buildShoeStats(shoe.rounds)}
        isRecording={shoe.status === 'active'}
        isConflict={shoe.conflictOf !== undefined}
      >
        <button
          type="button"
          className="button button-danger shoe-delete"
          disabled={!canDelete}
          aria-label={format(t.shoes.list.deleteNamed, { name })}
          onClick={({ detail }) => onDelete(shoe, detail === 0)}
        >
          {t.shoes.list.delete}
        </button>
      </ShoeCard>
    </li>
  )
})

const NO_ROUNDS: readonly Round[] = []
/** 올해 날짜에는 연도를 붙이지 않아 짧다. 올해가 될 수 없는 해로 잰다. */
const WIDEST_DATE = new Date(2088, 11, 28, 22, 58).getTime()
const WIDEST_COUNTS = { roundCount: MAX_ROUNDS, bankerCount: MAX_ROUNDS, playerCount: MAX_ROUNDS, tieCount: MAX_ROUNDS }

/** 줄 높이를 재는, 글이 가장 긴 줄. 보이지도 읽히지도 않는다. */
export const SampleRow = memo(function SampleRow({ ref, isRecording, isConflict }: { ref: Ref<HTMLLIElement>; isRecording: boolean; isConflict: boolean }) {
  const { t } = useI18n()
  return (
    <li ref={ref} className="shoe-sample" aria-hidden="true">
      <ShoeCard name={<span className="shoe-sample-name">0</span>} startedAt={WIDEST_DATE} rounds={NO_ROUNDS} stats={WIDEST_COUNTS} isRecording={isRecording} isConflict={isConflict}>
        <span className="button shoe-delete">{t.shoes.list.delete}</span>
      </ShoeCard>
    </li>
  )
})

interface ShoeCardProps {
  name: ReactNode
  startedAt: number
  rounds: readonly Round[]
  stats: Pick<ShoeStats, 'roundCount' | 'bankerCount' | 'playerCount' | 'tieCount'>
  isRecording: boolean
  isConflict: boolean
  /** 삭제 버튼 */
  children: ReactNode
}

function ShoeCard({ name, startedAt, rounds, stats, isRecording, isConflict, children }: ShoeCardProps) {
  const { t, format, dateTime } = useI18n()
  return (
    <div className="shoe-card">
      <div className="shoe-info">
        {name}
        <p className="shoe-meta muted">
          <span>{dateTime(startedAt)}</span>
          <span>{format(t.shoes.rounds, { count: stats.roundCount })}</span>
          {isRecording && <span className="shoe-badge">{t.shoes.recording}</span>}
          {isConflict && <span className="shoe-badge shoe-badge-warn">{t.shoes.conflict}</span>}
        </p>
        <p className="shoe-counts">
          <span>{`${t.common.winner.banker} ${stats.bankerCount}`}</span>
          <span>{`${t.common.winner.player} ${stats.playerCount}`}</span>
          <span>{`${t.common.winner.tie} ${stats.tieCount}`}</span>
        </p>
      </div>
      <MiniBigRoad rounds={rounds} />
      {children}
    </div>
  )
}
