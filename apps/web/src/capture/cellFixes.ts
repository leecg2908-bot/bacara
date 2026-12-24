// 사용자가 고친 칸을 다음 장면에도 적용한다. 같은 칸을 계속 잘못 읽어도 자동 기록이 멈추지 않게 한다.
import { MIN_CONFIDENCE, lowestConfidence } from '@scoreboard/vision'
import type { BoardCell, BoardSnapshot } from '@scoreboard/vision'
import type { CellFix } from '../state/types.ts'

type Place = Pick<BoardCell, 'col' | 'row'>

export interface CellFixes {
  /** board는 고치기 전에 화면에서 읽은 값 */
  add(fix: CellFix, board: BoardSnapshot): void
  has(place: Place): boolean
  /** isTrial이면 다른 로드 판일 수 있으므로 맞지 않아도 고친 칸을 잊지 않는다. */
  apply(board: BoardSnapshot, isTrial?: boolean): BoardSnapshot
  clear(): void
}

const keyOf = ({ col, row }: Place) => `${col}:${row}`

export function createCellFixes(): CellFixes {
  /** seen은 고칠 때 화면에서 읽힌 값. 없으면 빈칸 */
  const fixes = new Map<string, { fix: CellFix; seen: BoardCell | undefined }>()
  /** 마지막으로 고칠 때 화면에 있던 칸 */
  let base: readonly BoardCell[] = []
  /** 그 뒤로 화면에 나온 가장 큰 판 수 */
  let most = 0

  /** 열이 밀리거나 새 슈가 나오면 있던 칸의 색이 한꺼번에 바뀐다. 대로는 열마다 색이 번갈아 나온다. */
  function hasMoved(cells: ReadonlyMap<string, BoardCell>, total: number): boolean {
    const others = base.filter((cell) => !fixes.has(keyOf(cell)))
    // 견줄 칸이 없으면 판 수로만 안다.
    if (others.length === 0) return total < most
    // 판 수가 줄지 않았는데 사라진 칸은 어두운 창에 가려진 것이다.
    const rest = total < most ? others : others.filter((cell) => cells.has(keyOf(cell)))
    return rest.filter((cell) => cells.get(keyOf(cell))?.winner !== cell.winner).length * 3 > rest.length
  }

  return {
    has: (place) => fixes.has(keyOf(place)),
    clear: () => fixes.clear(),
    add(fix, board) {
      fixes.set(keyOf(fix), { fix, seen: board.cells.find((cell) => keyOf(cell) === keyOf(fix)) })
      base = board.cells
      most = board.counts?.total ?? 0
    },
    apply(board, isTrial = false) {
      if (fixes.size === 0) return board
      const cells = new Map(board.cells.map((cell) => [keyOf(cell), cell]))
      // 가려져서 읽지 못한 장면만 보고 잊지는 않는다.
      if (board.counts && board.minConfidence >= MIN_CONFIDENCE) {
        if (hasMoved(cells, board.counts.total)) {
          if (!isTrial) fixes.clear()
          return board
        }
        if (!isTrial) most = Math.max(most, board.counts.total)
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
