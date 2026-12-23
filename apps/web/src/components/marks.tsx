// 로드 한 칸의 모양 (디자인 시스템 5장). 한 칸을 1×1로 보고 그린다.
import type { BigRoadCell, DerivedRoadName, RoadColor, Settings, Winner } from '@scoreboard/core'
import { MARK_LETTERS } from './markLetters.ts'

export function DerivedShape({ road, color }: { road: DerivedRoadName; color: RoadColor }) {
  if (road === 'cockroach') return <path className={`stroke-${color}`} d="M0.2 0.8L0.8 0.2" strokeWidth="0.16" strokeLinecap="round" />
  if (road === 'small') return <circle className={`fill-${color}`} cx="0.5" cy="0.5" r="0.36" />
  return <circle className={`stroke-${color}`} cx="0.5" cy="0.5" r="0.31" strokeWidth="0.15" />
}

export function PairDots({ bankerPair, playerPair }: { bankerPair: boolean; playerPair: boolean }) {
  return (
    <>
      {bankerPair && <circle data-pair="banker" className="pair-dot fill-red" cx="0.17" cy="0.17" r="0.15" />}
      {playerPair && <circle data-pair="player" className="pair-dot fill-blue" cx="0.83" cy="0.83" r="0.15" />}
    </>
  )
}

export function BeadShape({ winner, markStyle }: { winner: Winner; markStyle: Settings['markStyle'] }) {
  return (
    <>
      <circle className={`fill-${winner}`} cx="0.5" cy="0.5" r="0.46" />
      <text className="bead-letter" x="0.5" y="0.5">
        {MARK_LETTERS[markStyle][winner]}
      </text>
    </>
  )
}

export function BigRoadShape({ cell }: { cell: BigRoadCell }) {
  return (
    <>
      {cell.value !== 'tie' && <circle className={`stroke-${cell.value}`} cx="0.5" cy="0.5" r="0.37" strokeWidth="0.12" />}
      {cell.tieCount > 0 && (
        <g data-tie={cell.tieCount}>
          <path className="stroke-tie" d="M0.2 0.8L0.8 0.2" strokeWidth="0.11" strokeLinecap="round" />
          {cell.tieCount > 1 && (
            <text className="tie-count" x="0.5" y="0.5">
              {cell.tieCount}
            </text>
          )}
        </g>
      )}
    </>
  )
}
