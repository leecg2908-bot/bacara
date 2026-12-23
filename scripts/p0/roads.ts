// P0 시험용 최소 로드 계산. 제품 코드는 P1에서 packages/core에 만든다.
import type { DerivedRoadName, MainWinner, RoadColor, Winner } from '@scoreboard/core'

export const ROWS = 6
export const LOOKBACK: Record<DerivedRoadName, 1 | 2 | 3> = { eye: 1, small: 2, cockroach: 3 }
export const DERIVED = ['eye', 'small', 'cockroach'] as const

export const cellKey = (col: number, row: number) => `${col}:${row}`

/** 한 번 꺾인 줄은 끝까지 오른쪽으로 간다 (TRD 4.2). */
export function layout<T>(sequence: readonly T[]): Array<{ col: number; row: number; value: T }> {
  const occupied = new Set<string>()
  const cells: Array<{ col: number; row: number; value: T }> = []
  let start = -1
  let col = 0
  let row = 0
  let turned = false
  let previous: T | undefined
  for (const value of sequence) {
    if (value !== previous) {
      do start += 1
      while (occupied.has(cellKey(start, 0)))
      col = start
      row = 0
      turned = false
    } else if (!turned && row + 1 < ROWS && !occupied.has(cellKey(col, row + 1))) {
      row += 1
    } else {
      turned = true
      do col += 1
      while (occupied.has(cellKey(col, row)))
    }
    occupied.add(cellKey(col, row))
    cells.push({ col, row, value })
    previous = value
  }
  return cells
}

/** 줄 길이 목록의 마지막 칸이 만드는 색. 아직 칸이 생기지 않으면 null. */
export function derivedColor(runs: readonly number[], lookback: number): RoadColor | null {
  const last = runs.length - 1
  const depth = runs[last]
  if (depth === undefined) return null
  if (depth === 1) {
    const near = runs[last - 1]
    const far = runs[last - 1 - lookback]
    return near === undefined || far === undefined ? null : near === far ? 'red' : 'blue'
  }
  const reference = runs[last - lookback]
  return reference === undefined ? null : depth === reference + 1 ? 'blue' : 'red'
}

export function derivedSequence(runs: readonly number[], lookback: number): RoadColor[] {
  const colors: RoadColor[] = []
  runs.forEach((length, index) => {
    const partial = runs.slice(0, index + 1)
    for (let depth = 1; depth <= length; depth += 1) {
      partial[index] = depth
      const color = derivedColor(partial, lookback)
      if (color) colors.push(color)
    }
  })
  return colors
}

export interface Board {
  cells: Map<string, { winner: MainWinner; ties: number }>
  runs: number[]
  last: MainWinner | null
  leadingTies: number
  counts: { total: number; banker: number; player: number; tie: number }
}

export function drawBoard(rounds: readonly Winner[]): Board {
  const main = rounds.filter((winner): winner is MainWinner => winner !== 'tie')
  const placed = layout(main)
  const cells: Board['cells'] = new Map()
  const runs: number[] = []
  let last: MainWinner | null = null
  let leadingTies = 0
  let index = -1
  for (const winner of rounds) {
    if (winner === 'tie') {
      const cell = placed[index]
      const target = cell && cells.get(cellKey(cell.col, cell.row))
      if (target) target.ties += 1
      else leadingTies += 1
      continue
    }
    index += 1
    const cell = placed[index]
    if (!cell) throw new Error('배치하지 못한 판이 있습니다.')
    cells.set(cellKey(cell.col, cell.row), { winner, ties: 0 })
    if (winner === last) runs.push((runs.pop() ?? 0) + 1)
    else runs.push(1)
    last = winner
  }
  const banker = main.filter((winner) => winner === 'banker').length
  return {
    cells,
    runs,
    last,
    leadingTies,
    counts: { total: rounds.length, banker, player: main.length - banker, tie: rounds.length - main.length },
  }
}

export function askColors(board: Board, winner: MainWinner): Record<DerivedRoadName, RoadColor | null> {
  const runs = [...board.runs]
  if (board.last === winner) runs.push((runs.pop() ?? 0) + 1)
  else runs.push(1)
  return {
    eye: derivedColor(runs, LOOKBACK.eye),
    small: derivedColor(runs, LOOKBACK.small),
    cockroach: derivedColor(runs, LOOKBACK.cockroach),
  }
}
