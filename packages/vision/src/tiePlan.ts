// 타이의 자리가 너무 여러 가지라 후보로 보여 줄 수 없을 때, 자리마다 몇 번 나왔는지 사용자에게 물어 순서를 정한다.
// 타이의 자리는 구슬판만 바꾼다. 대로와 중국점은 어느 자리여도 같다.
import type { Winner } from '@scoreboard/core'
import { checkCandidates, decodeScreen } from './crossCheck.ts'
import type { BoardSnapshot, ScreenProfile, TiePlan, TieSpot } from './types.ts'

const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0)

/** 타이를 뺀 순서가 하나로 정해지지 않으면 null. 그때는 물어도 정할 수 없다. */
export function planTies(screen: BoardSnapshot, profile: ScreenProfile): TiePlan | null {
  const { counts } = screen
  if (!counts) return null
  const decoded = decodeScreen(screen, profile)
  if (!decoded.ok) return null
  const plans = decoded.readings.map(({ sequence, marked, faint }): TiePlan => {
    // 집계의 타이가 표시된 칸에 다 있으면 초록 기운만 있는 칸은 묻지 않는다.
    const faded = counts.tie > marked.length ? faint.map((spot) => ({ ...spot, isFaint: true as const })) : []
    const places = [...marked, ...faded].sort((a, b) => a.index - b.index)
    const spots = places.flatMap(({ index, ...place }): TieSpot[] => {
      const spot = { ...place, winner: sequence[index] ?? 'banker' }
      // 첫 칸의 타이는 첫 결과의 앞인지 뒤인지 화면으로 알 수 없다.
      return index === 0 ? [0, 1].map((after) => ({ ...spot, after, known: 0 })) : [{ ...spot, after: index + 1, known: 'isFaint' in place ? 0 : 1 }]
    })
    return { rounds: sequence, total: counts.tie, spots }
  })
  // 타이의 자리는 그림을 바꾸지 않으므로, 아무렇게나 놓아 보고 화면과 다른 순서를 걸러 낸다.
  const samples = plans.map((plan) => completeTies(plan, anyTies(plan)))
  const { candidates } = checkCandidates(samples.filter((sample) => sample !== null), screen, profile)
  const [only] = candidates
  return (candidates.length === 1 && plans[samples.findIndex((sample) => sample?.join() === only?.join())]) || null
}

/** 화면과 맞는 배치 하나. 남는 타이는 모두 마지막 자리에 놓는다. */
function anyTies({ spots, total }: TiePlan): number[] {
  const last = spots.length - 1
  const least = spots.map(({ after, known, isFaint }) => (after === 0 && !isFaint ? 1 : known))
  return least.map((count, index) => (index === last ? total - sum(least.slice(0, last)) : count))
}

/** 자리마다 정한 타이 수를 넣은 전체 순서. 집계와 다르거나 타이가 표시된 칸이 비면 null이다. */
export function completeTies({ rounds, spots, total }: TiePlan, ties: readonly number[]): Winner[] | null {
  if (ties.length !== spots.length || sum(ties) !== total || ties.some((count) => !Number.isInteger(count) || count < 0)) return null
  const isMarked = spots.every(({ col, row, isFaint }) => isFaint || sum(ties.filter((_, index) => spots[index]?.col === col && spots[index]?.row === row)) > 0)
  if (!isMarked) return null
  const tiesAt = (after: number) => Array.from({ length: sum(ties.filter((_, index) => spots[index]?.after === after)) }, (): Winner => 'tie')
  return [...tiesAt(0), ...rounds.flatMap((winner, index): Winner[] => [winner, ...tiesAt(index + 1)])]
}
