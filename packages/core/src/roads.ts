// nine-road-baccarat-lab(MIT)의 src/game/roads.ts에서 옮기고 꺾인 줄의 배치를 고쳤다.
import type { BigRoadCell, MainWinner, RoadCell, RoadColor, RoadInput, Roads, Winner } from './types.ts'

export type Lookback = 1 | 2 | 3

const ROWS = 6
const cellKey = (row: number, col: number) => `${row}:${col}`

/** 한 번 오른쪽으로 꺾인 줄은 아래가 비어 있어도 끝까지 오른쪽으로 간다 (TRD 4.2). */
function layoutSequence<T extends string>(sequence: readonly T[]): Array<RoadCell<T>> {
  const occupied = new Set<string>()
  const cells: Array<RoadCell<T>> = []
  let startCol = -1
  let row = 0
  let col = 0
  let turned = false
  let previous: T | undefined

  sequence.forEach((value, sourceIndex) => {
    if (value !== previous) {
      startCol += 1
      while (occupied.has(cellKey(0, startCol))) startCol += 1
      row = 0
      col = startCol
      turned = false
    } else if (!turned && row + 1 < ROWS && !occupied.has(cellKey(row + 1, col))) {
      row += 1
    } else {
      turned = true
      col += 1
      while (occupied.has(cellKey(row, col))) col += 1
    }
    occupied.add(cellKey(row, col))
    cells.push({ row, col, value, sourceIndex })
    previous = value
  })

  return cells
}

const isMain = (record: RoadInput): record is RoadInput & { winner: MainWinner } => record.winner !== 'tie'

/** 같은 결과가 이어진 묶음의 길이. 타이는 세지 않는다. */
function runLengths(records: readonly RoadInput[]): number[] {
  const lengths: number[] = []
  let previous: MainWinner | null = null
  for (const { winner } of records.filter(isMain)) {
    if (winner === previous) lengths.push((lengths.pop() ?? 0) + 1)
    else lengths.push(1)
    previous = winner
  }
  return lengths
}

export function buildBeadPlate(records: readonly RoadInput[]): Array<RoadCell<Winner>> {
  return records.map((record, index) => ({
    row: index % ROWS,
    col: Math.floor(index / ROWS),
    value: record.winner,
    sourceIndex: index,
  }))
}

/** 타이는 바로 앞 판의 칸에 겹친다. 첫 결과 전의 타이는 첫 결과가 나오면 그 칸으로 옮긴다. */
export function buildBigRoad(records: readonly RoadInput[]): BigRoadCell[] {
  const cells: BigRoadCell[] = layoutSequence(records.filter(isMain).map((record) => record.winner)).map((position) => ({
    ...position,
    tieCount: 0,
    playerPair: false,
    bankerPair: false,
    roundIds: [],
  }))
  if (cells.length === 0 && records.length > 0) {
    cells.push({ row: 0, col: 0, value: 'tie', sourceIndex: 0, tieCount: 0, playerPair: false, bankerPair: false, roundIds: [] })
  }

  let index = -1
  for (const record of records) {
    if (record.winner !== 'tie') index += 1
    const cell = cells[Math.max(index, 0)]
    if (!cell) continue
    if (record.winner === 'tie') cell.tieCount += 1
    cell.playerPair ||= record.playerPair
    cell.bankerPair ||= record.bankerPair
    cell.roundIds.push(record.id)
  }
  return cells
}

/** 중국점의 색 순서. lookback은 대안로 1, 소로 2, 갑충로 3이다. */
export function deriveRoadSequence(records: readonly RoadInput[], lookback: Lookback): RoadColor[] {
  const lengths = runLengths(records)
  return lengths.flatMap((length, index) => {
    const colors: RoadColor[] = []
    const previous = lengths[index - 1]
    const beforePrevious = lengths[index - 1 - lookback]
    if (previous !== undefined && beforePrevious !== undefined) {
      colors.push(previous === beforePrevious ? 'red' : 'blue')
    }
    const reference = lengths[index - lookback]
    if (reference !== undefined) {
      // 비교할 열보다 처음 한 칸 길어질 때만 파랑이다. 그 뒤로 더 길어지면 다시 빨강이다.
      for (let row = 1; row < length; row += 1) colors.push(row === reference ? 'blue' : 'red')
    }
    return colors
  })
}

export function buildDerivedRoad(records: readonly RoadInput[], lookback: Lookback): Array<RoadCell<RoadColor>> {
  return layoutSequence(deriveRoadSequence(records, lookback))
}

export function buildRoads(records: readonly RoadInput[]): Roads {
  return {
    beadPlate: buildBeadPlate(records),
    bigRoad: buildBigRoad(records),
    eye: buildDerivedRoad(records, 1),
    small: buildDerivedRoad(records, 2),
    cockroach: buildDerivedRoad(records, 3),
  }
}
