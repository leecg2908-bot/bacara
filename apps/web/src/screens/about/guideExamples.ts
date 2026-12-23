// 읽는 법의 예시. 판 순서를 고정하고, 강조할 칸은 계산한 로드에서 조건으로 찾는다.
import type { RoadCell, RoadColor, Roads, Round, Winner } from '@scoreboard/core'
import type { RoadKind } from '../../components/RoadBoard.tsx'
import type { Dictionary } from '../../i18n/dictionary.ts'

/** B, P, T 순서. 결과 뒤의 소문자 b, p는 페어다. */
export const GUIDE_SEQUENCE = 'BBPPPTBPbPBBBBBBBBTTPBB'

const WINNERS: Record<string, Winner> = { B: 'banker', P: 'player', T: 'tie' }

export function roundsOfGuide(sequence: string = GUIDE_SEQUENCE): Round[] {
  return [...sequence.matchAll(/([BPT])([bp]*)/g)].map(([, winner = 'T', pairs = ''], index) => ({
    id: `guide-${index}`,
    winner: WINNERS[winner] ?? 'tie',
    bankerPair: pairs.includes('b'),
    playerPair: pairs.includes('p'),
    source: 'manual',
    recordedAt: 0,
  }))
}

export interface GuideExample {
  key: Exclude<keyof Dictionary['about']['example'], 'highlighted'>
  /** roads[종류]에서의 위치. 없으면 -1 */
  find: (roads: Roads, rounds: readonly Round[]) => number
}

const colored = (cells: Array<RoadCell<RoadColor>>, color: RoadColor) => cells.findIndex((cell) => cell.value === color)

const derived = (road: 'eye' | 'small' | 'cockroach'): GuideExample[] => [
  { key: 'red', find: (roads) => colored(roads[road], 'red') },
  { key: 'blue', find: (roads) => colored(roads[road], 'blue') },
]

export const GUIDE_EXAMPLES: Record<RoadKind, GuideExample[]> = {
  beadPlate: [
    { key: 'tie', find: (roads) => roads.beadPlate.findIndex((cell) => cell.value === 'tie') },
    { key: 'pair', find: (_, rounds) => rounds.findIndex((round) => round.bankerPair || round.playerPair) },
  ],
  bigRoad: [
    { key: 'newColumn', find: (roads) => roads.bigRoad.findIndex((cell) => cell.col === 1) },
    { key: 'tie', find: (roads) => roads.bigRoad.findIndex((cell) => cell.tieCount > 0) },
    {
      key: 'turn',
      find: (roads) =>
        roads.bigRoad.findIndex((cell, index, cells) => {
          const previous = cells[index - 1]
          return previous !== undefined && previous.value === cell.value && previous.row === cell.row
        }),
    },
  ],
  eye: derived('eye'),
  small: derived('small'),
  cockroach: derived('cockroach'),
}
