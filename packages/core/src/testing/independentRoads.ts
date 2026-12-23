// 시험 전용 비교 판정기. roads.ts와 askRoad.ts를 보지 않고 로드 규칙 설명만 옮겼다.
// 빠르기보다 읽기 쉬움이 먼저다. index.ts에서 내보내지 않는다.
import type { MainWinner, RoadColor, RoadInput } from '../types.ts'

const HEIGHT = 6

export type Lookback = 1 | 2 | 3

/** 검사가 실제로 오류를 잡는지 확인할 때만 쓰는 일부러 틀린 규칙 */
export type Fault =
  /** 한 번 꺾인 줄이 아래 칸이 비면 다시 내려간다 */
  | 'tail-goes-down-again'
  /** "윗칸에도 없으면 빨강"을 빼고, 같은 높이가 없으면 파랑으로 한다 */
  | 'skip-above-rule'
  /** 비교 거리를 n+1로 쓴다 */
  | 'wrong-distance'
  /** 새 열의 첫 판에서 같으면 파랑, 다르면 빨강 */
  | 'new-column-inverted'
  /** 새 줄이 맨 위 칸이 차 있는지 보지 않는다 */
  | 'ignore-occupied-top'

export interface JudgeCell<T> {
  row: number
  col: number
  value: T
}

export interface JudgeAsk {
  color: RoadColor | null
  cell: { row: number; col: number } | null
}

/** 값이 차례로 놓이는 칸. 대로와 중국점이 같은 배치 규칙을 쓴다. */
function place<T>(values: readonly T[], fault?: Fault): Array<JudgeCell<T>> {
  const grid: Array<Array<T | undefined>> = Array.from({ length: HEIGHT }, () => [])
  const isFilled = (row: number, col: number) => grid[row]![col] !== undefined
  const cells: Array<JudgeCell<T>> = []
  let row = 0
  let col = 0
  let startCol = -1
  let turned = false

  values.forEach((value, index) => {
    if (index > 0 && values[index - 1] === value) {
      // 같은 결과: 아래로. 맨 아래이거나 아래 칸이 차 있으면 오른쪽으로.
      const mayGoDown = !turned || fault === 'tail-goes-down-again'
      if (mayGoDown && row + 1 < HEIGHT && !isFilled(row + 1, col)) {
        row += 1
      } else {
        turned = true
        col += 1
        while (isFilled(row, col)) col += 1
      }
    } else {
      // 새 줄: 직전 줄이 시작한 열보다 오른쪽에서 맨 위 칸이 빈 첫 열.
      col = startCol + 1
      while (fault !== 'ignore-occupied-top' && isFilled(0, col)) col += 1
      row = 0
      startCol = col
      turned = false
    }
    grid[row]![col] = value
    cells.push({ row, col, value })
  })
  return cells
}

/** 타이를 뺀 결과 */
function mainResults(records: readonly RoadInput[]): MainWinner[] {
  return records.flatMap((record) => (record.winner === 'tie' ? [] : [record.winner]))
}

/** 중국점의 색을 생긴 순서대로 돌려준다. */
export function judgeColors(records: readonly RoadInput[], lookback: Lookback, fault?: Fault): RoadColor[] {
  const n = fault === 'wrong-distance' ? lookback + 1 : lookback
  // 중국점의 열은 화면의 칸이 아니라 같은 결과가 이어진 묶음이다.
  const columns: MainWinner[][] = []
  const colors: RoadColor[] = []

  for (const winner of mainResults(records)) {
    const last = columns.at(-1)
    if (last && last[0] === winner) last.push(winner)
    else columns.push([winner])

    const col = columns.length - 1
    const depth = columns[col]!.length - 1 // 지금 칸의 높이. 맨 위가 0

    if (depth === 0) {
      // 새 열의 첫 판: 바로 앞 열과 거기서 n열 더 왼쪽 열의 길이를 비교한다.
      const previous = columns[col - 1]
      const farther = columns[col - 1 - n]
      if (!previous || !farther) continue
      const same = previous.length === farther.length
      colors.push(same === (fault !== 'new-column-inverted') ? 'red' : 'blue')
    } else {
      // 두 번째 판부터: n열 왼쪽의 같은 높이를 본다.
      const left = columns[col - n]
      if (!left) continue
      if (left[depth] !== undefined) colors.push('red')
      else if (fault === 'skip-above-rule' || left[depth - 1] !== undefined) colors.push('blue')
      else colors.push('red')
    }
  }
  return colors
}

export function judgeBigRoad(records: readonly RoadInput[], fault?: Fault): Array<JudgeCell<MainWinner>> {
  return place(mainResults(records), fault)
}

export function judgeDerivedRoad(
  records: readonly RoadInput[],
  lookback: Lookback,
  fault?: Fault,
): Array<JudgeCell<RoadColor>> {
  return place(judgeColors(records, lookback, fault), fault)
}

/** 問路: 다음 판이 winner라고 가정했을 때 중국점에 새로 생기는 칸 */
export function judgeAsk(
  records: readonly RoadInput[],
  lookback: Lookback,
  winner: MainWinner,
  fault?: Fault,
): JudgeAsk {
  const next: RoadInput = { id: 'ask', winner, playerPair: false, bankerPair: false }
  const before = judgeColors(records, lookback, fault)
  const after = judgeDerivedRoad([...records, next], lookback, fault)
  if (after.length === before.length) return { color: null, cell: null }
  const added = after[after.length - 1]!
  return { color: added.value, cell: { row: added.row, col: added.col } }
}
