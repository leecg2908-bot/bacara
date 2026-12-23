// P0 시험용 대조. 규칙은 TRD 6.3.
import type { MainWinner, Winner } from '@scoreboard/core'
import type { PanelReading } from './readPanel.ts'
import { DERIVED, LOOKBACK, ROWS, askColors, cellKey, derivedSequence, drawBoard, layout } from './roads.ts'
import type { Board } from './roads.ts'

type Screen = Pick<PanelReading, 'big' | 'derived' | 'counts'>
export type Checks = { counts: boolean; derived: boolean }

export function sameBig(board: Board, big: PanelReading['big']): boolean {
  if (board.cells.size !== big.size) return false
  for (const [key, cell] of board.cells) {
    const seen = big.get(key)
    if (!seen || seen.winner !== cell.winner || seen.tie !== cell.ties > 0) return false
  }
  return true
}

export function sameCounts(board: Board, counts: PanelReading['counts']): boolean {
  if (!counts) return false
  const { total, banker, player, tie } = board.counts
  return counts.total === total && counts.banker === banker && counts.player === player && counts.tie === tie
}

/** 보이는 열을 넘는 중국점은 밀렸을 수 있으므로 비교하지 않고 통과시킨다. */
export function sameDerived(board: Board, derived: PanelReading['derived'], columns = 26): boolean {
  return DERIVED.every((name) => {
    const cells = layout(derivedSequence(board.runs, LOOKBACK[name]))
    if (cells.some((cell) => cell.col >= columns)) return true
    return cells.length === derived[name].size && cells.every((cell) => derived[name].get(cellKey(cell.col, cell.row)) === cell.value)
  })
}

export function sameAsk(board: Board, ask: PanelReading['ask']): boolean {
  return (['banker', 'player'] as const).every((winner) => {
    const expected = askColors(board, winner)
    return DERIVED.every((name) => ask[winner][name] === expected[name])
  })
}

const WINNERS: readonly Winner[] = ['banker', 'player', 'tie']
const EXTENSIONS: Winner[][] = [[]]
for (let index = 0; EXTENSIONS.length < 40; index += 1) {
  for (const winner of WINNERS) EXTENSIONS.push([...(EXTENSIONS[index] ?? []), winner])
}

/** 기록 뒤에 0~3판을 붙인 40개 후보 중 화면과 같은 것을 모두 돌려준다. */
export function matchingExtensions(ledger: readonly Winner[], screen: Screen, checks: Checks): Winner[][] {
  return EXTENSIONS.filter((extension) => {
    const board = drawBoard([...ledger, ...extension])
    return (
      (!checks.counts || sameCounts(board, screen.counts)) &&
      sameBig(board, screen.big) &&
      (!checks.derived || sameDerived(board, screen.derived))
    )
  })
}

/** 대로 그림에 맞는 순서를 모두 구한다. 처음 연결할 때만 쓴다. */
export function decodeBig(big: ReadonlyMap<string, { winner: MainWinner }>): MainWinner[][] {
  const winnerAt = (col: number, row: number) => big.get(cellKey(col, row))?.winner
  const first = winnerAt(0, 0)
  const solutions: MainWinner[][] = []
  const used = new Set<string>()

  const search = (from: number, winner: MainWinner, sequence: MainWinner[]): void => {
    if (used.size === big.size) {
      solutions.push([...sequence])
      return
    }
    let start = from
    while (used.has(cellKey(start, 0))) start += 1
    // 지나간 열에 설명되지 않은 칸이 남았으면 이 가지는 틀렸다.
    for (let col = 0; col < start; col += 1) {
      for (let row = 0; row < ROWS; row += 1) if (big.has(cellKey(col, row)) && !used.has(cellKey(col, row))) return
    }
    const path: string[] = []
    let col = start
    let row = 0
    let turned = false
    while (winnerAt(col, row) === winner && !used.has(cellKey(col, row))) {
      used.add(cellKey(col, row))
      path.push(cellKey(col, row))
      sequence.push(winner)
      search(start + 1, winner === 'banker' ? 'player' : 'banker', sequence)
      if (!turned && row + 1 < ROWS && !used.has(cellKey(col, row + 1))) row += 1
      else {
        turned = true
        do col += 1
        while (used.has(cellKey(col, row)))
      }
    }
    for (const key of path) used.delete(key)
    sequence.length -= path.length
  }

  if (first) search(0, first, [])
  return solutions
}

/** 처음 연결: 가능한 순서를 모두 구하고 타이를 넣은 뒤 집계와 중국점으로 거른다. */
export function initialCandidates(screen: Screen, checks: Checks): Winner[][] {
  return decodeBig(screen.big)
    .map((sequence) =>
      layout(sequence).flatMap<Winner>((cell) => (screen.big.get(cellKey(cell.col, cell.row))?.tie ? [cell.value, 'tie'] : [cell.value])),
    )
    .filter((rounds) => {
      const board = drawBoard(rounds)
      return (!checks.counts || sameCounts(board, screen.counts)) && (!checks.derived || sameDerived(board, screen.derived))
    })
}
