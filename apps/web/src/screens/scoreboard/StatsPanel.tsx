import { useId, useMemo } from 'react'
import { buildShoeStats } from '@scoreboard/core'
import type { Round } from '@scoreboard/core'
import { useI18n } from '../../i18n/useI18n.ts'

/** 횟수만 보여 준다. 퍼센트는 다음 결과를 짐작하게 하므로 표시하지 않는다. */
export function StatsPanel({ rounds }: { rounds: readonly Round[] }) {
  const { t } = useI18n()
  const id = useId()
  const stats = useMemo(() => buildShoeStats(rounds), [rounds])
  const items = [
    [t.common.winner.banker, stats.bankerCount],
    [t.common.winner.player, stats.playerCount],
    [t.common.winner.tie, stats.tieCount],
    [t.common.pair.banker, stats.bankerPairCount],
    [t.common.pair.player, stats.playerPairCount],
  ] as const
  return (
    <section className="panel stats" aria-labelledby={id}>
      <h2 id={id}>{t.board.stats.title}</h2>
      <dl>
        {items.map(([name, count]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
