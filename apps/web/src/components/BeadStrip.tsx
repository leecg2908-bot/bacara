import type { Winner } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { BeadShape } from './marks.tsx'
import './beadStrip.css'

type Sequence = readonly Winner[]

export interface DifferingPart {
  /** 0부터 세는 판 위치. 이어져 있다. */
  indexes: number[]
}

/** 순서끼리 다른 판과 그 앞뒤 한 판. 떨어져 있으면 나눈다. */
export function differingParts(sequences: readonly Sequence[]): DifferingPart[] {
  const length = Math.max(0, ...sequences.map((winners) => winners.length))
  const parts: DifferingPart[] = []
  for (let index = 0; index < length; index += 1) {
    if (![index - 1, index, index + 1].some((at) => differsAt(sequences, at))) continue
    const current = parts.at(-1)?.indexes
    if (current?.at(-1) === index - 1) current.push(index)
    else parts.push({ indexes: [index] })
  }
  return parts
}

const differsAt = (sequences: readonly Sequence[], index: number) => new Set(sequences.map((winners) => winners[index])).size > 1

interface BeadStripProps {
  /** 비교하는 순서 전체. 다른 판에 테두리를 그린다. */
  sequences: readonly Sequence[]
  winners: Sequence
  part: DifferingPart
}

/** 비교할 부분의 결과를 구슬 모양으로 한 줄에 그린다. */
export function BeadStrip({ sequences, winners, part }: BeadStripProps) {
  const { t, format } = useI18n()
  const { markStyle } = useSettings()
  const spoken = part.indexes.map((index) => {
    const winner = winners[index]
    return format(t.common.road_board.round, { number: index + 1, winner: winner ? t.common.winner[winner] : t.auto.panel.none })
  })
  return (
    <span className="bead-strip" role="img" aria-label={spoken.join(', ')}>
      {part.indexes.map((index) => {
        const winner = winners[index]
        return (
          <svg key={index} viewBox="0 0 1 1" data-differs={differsAt(sequences, index) || undefined} aria-hidden="true">
            {winner && <BeadShape winner={winner} markStyle={markStyle} />}
          </svg>
        )
      })}
    </span>
  )
}
