import { memo, useMemo } from 'react'
import { buildBigRoad } from '@scoreboard/core'
import type { Round } from '@scoreboard/core'
import { BigRoadShape, PairDots } from '../../components/marks.tsx'
import '../../components/roadBoard.css'

const COLUMNS = 28
const ROWS = 6

/** 줄에 놓는 작은 대로. 최신 열 쪽을 보여 준다. 판 수와 횟수가 글로 있으므로 낭독기에는 숨긴다. */
export const MiniBigRoad = memo(function MiniBigRoad({ rounds }: { rounds: readonly Round[] }) {
  const cells = useMemo(() => buildBigRoad(rounds), [rounds])
  const start = Math.max(0, Math.max(-1, ...cells.map((cell) => cell.col)) + 1 - COLUMNS)
  return (
    <svg className="mini-road" viewBox={`${start} 0 ${COLUMNS} ${ROWS}`} preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <rect className="mini-road-grid" x={start} y="0" width={COLUMNS} height={ROWS} />
      {cells
        .filter((cell) => cell.col >= start)
        .map((cell) => (
          <g key={`${cell.col}-${cell.row}`} data-mark={cell.value} transform={`translate(${cell.col} ${cell.row})`}>
            {/* 이 크기에서는 타이 횟수 글자를 읽을 수 없어 사선만 그린다. */}
            <BigRoadShape cell={{ ...cell, tieCount: Math.min(cell.tieCount, 1) }} />
            <PairDots bankerPair={cell.bankerPair} playerPair={cell.playerPair} />
          </g>
        ))}
    </svg>
  )
})
