import { useEffect, useState } from 'react'
import type { AskRoad, DerivedRoadName, MainWinner } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import { DerivedShape } from './marks.tsx'
import './askRoadRows.css'

const WINNERS: readonly MainWinner[] = ['banker', 'player']
const ROADS: readonly DerivedRoadName[] = ['eye', 'small', 'cockroach']

interface AskRoadRowsProps {
  ask: AskRoad
  compact?: boolean
  /** 가리키거나 누른 줄. 주지 않으면 누를 수 없는 줄로 그린다. */
  onPreview?: (winner: MainWinner | null) => void
}

export function AskRoadRows({ ask, compact = false, onPreview }: AskRoadRowsProps) {
  const { t, format } = useI18n()
  const [pointed, setPointed] = useState<MainWinner | null>(null)
  const [pinned, setPinned] = useState<MainWinner | null>(null)
  const [shownAsk, setShownAsk] = useState(ask)
  if (shownAsk !== ask) {
    // 판이 바뀌면 눌러 둔 미리보기는 지난 판의 것이므로 끈다.
    setShownAsk(ask)
    setPinned(null)
  }
  const active = pointed ?? pinned
  useEffect(() => onPreview?.(active), [active, onPreview])

  return (
    <div className={compact ? 'ask-rows ask-compact' : 'ask-rows'}>
      {WINNERS.map((winner) => {
        const lead = winner === 'banker' ? t.common.ask.ifBanker : t.common.ask.ifPlayer
        const color = (road: DerivedRoadName) => t.common.color[ask[winner][road] ?? 'none']
        const label = format(t.common.ask.spoken, { lead, eye: color('eye'), small: color('small'), cockroach: color('cockroach') })
        const content = (
          <>
            <span className="ask-lead">
              <svg viewBox="0 0 1 1" aria-hidden="true">
                <circle className={`fill-${winner}`} cx="0.5" cy="0.5" r="0.5" />
              </svg>
              {lead}
            </span>
            <span className="ask-marks">
              {ROADS.map((road) => (
                <AskMark key={road} road={road} color={ask[winner][road]} />
              ))}
            </span>
          </>
        )
        if (!onPreview) {
          return (
            <div key={winner} className="ask-row" role="img" aria-label={label}>
              {content}
            </div>
          )
        }
        return (
          <button
            key={winner}
            type="button"
            className="ask-row"
            aria-label={label}
            aria-pressed={pinned === winner}
            data-active={active === winner || undefined}
            onPointerEnter={(event) => event.pointerType !== 'touch' && setPointed(winner)}
            onPointerLeave={() => setPointed(null)}
            onFocus={(event) => event.currentTarget.matches(':focus-visible') && setPointed(winner)}
            onBlur={() => setPointed(null)}
            onClick={() => {
              setPointed(null)
              setPinned(pinned === winner ? null : winner)
            }}
          >
            {content}
          </button>
        )
      })}
    </div>
  )
}

function AskMark({ road, color }: { road: DerivedRoadName; color: 'red' | 'blue' | null }) {
  return (
    <svg className="ask-mark" viewBox="0 0 1 1" data-ask={color ?? 'none'} aria-hidden="true">
      {color ? <DerivedShape road={road} color={color} /> : <path className="ask-none" d="M0.2 0.5H0.8" />}
    </svg>
  )
}
