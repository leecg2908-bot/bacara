import { memo, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Round } from '@scoreboard/core'
import { useI18n } from '../../i18n/useI18n.ts'

interface RoundTableProps {
  rounds: readonly Round[]
  /** 보고 있는 시점. 1부터 세는 판 번호이고 0이면 아무 줄도 아니다. */
  position: number
  onSelect: (position: number) => void
}

export const RoundTable = memo(function RoundTable({ rounds, position, onSelect }: RoundTableProps) {
  const { t, format, time } = useI18n()
  const words = t.shoes.detail
  const titleId = useId()
  const body = useRef<HTMLTableSectionElement>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const last = rounds.length - 1
  // 줄이 200개여도 Tab은 한 번만 멈추고 방향키로 옮긴다.
  const stop = Math.max(0, Math.min(chosen ?? position - 1, last))

  const move = (event: KeyboardEvent) => {
    const next = { ArrowUp: stop - 1, ArrowDown: stop + 1, Home: 0, End: last }[event.key]
    if (next === undefined) return
    event.preventDefault()
    if (next < 0 || next > last) return
    setChosen(next)
    body.current?.querySelectorAll('button')[next]?.focus()
  }

  return (
    <section className="round-list panel" aria-labelledby={titleId}>
      <h2 id={titleId}>{words.table}</h2>
      {rounds.length === 0 ? (
        <p className="muted">{words.noRounds}</p>
      ) : (
        <div className="round-scroller">
          <table aria-labelledby={titleId}>
            <thead>
              <tr>
                {(['round', 'result', 'pair', 'source', 'time'] as const).map((column) => (
                  <th key={column} scope="col">
                    {words.column[column]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={body} onKeyDown={move}>
              {rounds.map((round, index) => (
                // 버튼의 누름도 여기로 올라온다.
                <tr key={round.id} aria-current={index === position - 1 ? 'true' : undefined} onClick={() => onSelect(index + 1)}>
                  <td>
                    <button type="button" tabIndex={index === stop ? 0 : -1} aria-label={format(words.goTo, { number: index + 1 })} onFocus={() => setChosen(index)}>
                      {index + 1}
                    </button>
                  </td>
                  <td>
                    <span className={`result-dot result-${round.winner}`} aria-hidden="true" />
                    {t.common.winner[round.winner]}
                  </td>
                  <td>
                    {round.bankerPair && <span>{t.common.pair.banker}</span>}
                    {round.playerPair && <span>{t.common.pair.player}</span>}
                    {!round.bankerPair && !round.playerPair && <span className="muted">{t.common.color.none}</span>}
                  </td>
                  <td>{words.source[round.source]}</td>
                  <td>{time(round.recordedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
})
