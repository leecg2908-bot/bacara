// 사용자가 고친 칸을 다음 장면에도 적용한다. 같은 칸을 계속 잘못 읽어도 자동 기록이 멈추지 않게 한다.
import { MIN_CONFIDENCE, lowestConfidence } from '@scoreboard/vision'
import type { BoardCell, BoardSnapshot } from '@scoreboard/vision'
import type { CellFix } from '../state/types.ts'

type Place = Pick<BoardCell, 'col' | 'row'>

export interface CellFixes {
  /** board는 고치기 전에 화면에서 읽은 값 */
  add(fix: CellFix, board: BoardSnapshot): void
  has(place: Place): boolean
  apply(board: BoardSnapshot): BoardSnapshot
  clear(): void
}

const keyOf = ({ col, row }: Place) => `${col}:${row}`

export function createCellFixes(): CellFixes {
  /** seen은 고칠 때 화면에서 읽힌 값. 없으면 빈칸 */
  const fixes = new Map<string, { fix: CellFix; seen: BoardCell | undefined }>()
  /** 마지막으로 고칠 때 화면에 있던 칸 */
  let base: readonly BoardCell[] = []

  /** 열이 밀리거나 새 슈가 나오면 있던 칸의 색이 한꺼번에 바뀐다. 대로는 열마다 색이 번갈아 나온다. */
  function hasMoved(cells: ReadonlyMap<string, BoardCell>): boolean {
    const others = base.filter((cell) => !fixes.has(keyOf(cell)))
    return others.filter((cell) => cells.get(keyOf(cell))?.winner !== cell.winner).length * 3 > others.length
  }

  return {
    has: (place) => fixes.has(keyOf(place)),
    clear: () => fixes.clear(),
    add(fix, board) {
      fixes.set(keyOf(fix), { fix, seen: board.cells.find((cell) => keyOf(cell) === keyOf(fix)) })
      base = board.cells
    },
    apply(board) {
      if (fixes.size === 0) return board
      const cells = new Map(board.cells.map((cell) => [keyOf(cell), cell]))
      // 가려져서 읽지 못한 장면만 보고 잊지는 않는다.
      if (board.counts && board.minConfidence >= MIN_CONFIDENCE && hasMoved(cells)) {
        fixes.clear()
        return board
      }
      let { covered } = board
      for (const [key, { fix, seen }] of fixes) {
        const now = cells.get(key)
        // 고칠 때와 다르게 읽히면 화면을 따른다.
        if (now?.winner !== seen?.winner) continue
        cells.delete(key)
        covered = covered.filter((cell) => keyOf(cell) !== key)
        if (!fix.winner) continue
        const tieMark = now && now.tieMark !== seen?.tieMark ? now.tieMark : fix.tieMark
        cells.set(key, { ...fix, winner: fix.winner, tieMark, confidence: 1 })
      }
      // 고친 칸은 더 의심하지 않으므로 나머지 칸으로 신뢰도를 다시 정한다.
      const fixed = { cells: [...cells.values()].sort((a, b) => a.col - b.col || a.row - b.row), covered }
      return { ...board, ...fixed, minConfidence: lowestConfidence(fixed) }
    },
  }
}
