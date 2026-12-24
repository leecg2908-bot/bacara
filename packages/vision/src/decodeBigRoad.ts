// 대로 그림에서 판 순서를 되돌린다. 붙일 기록이 없는 처음 연결에만 쓴다 (TRD 6.3).
import type { MainWinner } from '@scoreboard/core'
import { ROWS } from './readCells.ts'

export interface BigRoadMark {
  col: number
  row: number
  winner: MainWinner
}

export type DecodeResult =
  | { ok: true; sequences: MainWinner[][] }
  /** scrolled: 왼쪽 열이 사라져 앞부분을 알 수 없음. unreadable: 로드 규칙으로 만들 수 없는 그림 */
  | { ok: false; reason: 'scrolled' | 'unreadable' }

const keyOf = (col: number, row: number) => `${col}:${row}`
const MAX_STEPS = 5000
const MAX_SEQUENCES = 32

/**
 * 그림에 맞는 순서를 모두 구한다. 긴 줄이 꺾이면 서로 다른 순서가 같은 그림이 될 수 있다.
 * mainCount는 집계에서 타이를 뺀 판 수. 집계를 못 읽었으면 null.
 */
export function decodeBigRoad(marks: readonly BigRoadMark[], { columns, mainCount }: { columns: number; mainCount: number | null }): DecodeResult {
  const reachesEnd = marks.some((mark) => mark.col >= columns - 1)
  if (mainCount === null ? reachesEnd : reachesEnd && mainCount > marks.length) return { ok: false, reason: 'scrolled' }
  if (mainCount !== null && mainCount !== marks.length) return { ok: false, reason: 'unreadable' }
  if (marks.length === 0) return { ok: true, sequences: [[]] }

  const board = new Map(marks.map((mark) => [keyOf(mark.col, mark.row), mark.winner]))
  const used = new Set<string>()
  const sequences: MainWinner[][] = []
  let steps = 0
  let overflowed = false

  const isOpen = (col: number, row: number, winner: MainWinner) => board.get(keyOf(col, row)) === winner && !used.has(keyOf(col, row))

  /** from 열부터 winner의 줄을 놓을 수 있는 모든 길이로 놓아 본다. */
  const search = (from: number, winner: MainWinner, sequence: MainWinner[]): void => {
    if (overflowed) return
    if (used.size === board.size) {
      sequences.push([...sequence])
      if (sequences.length > MAX_SEQUENCES) overflowed = true
      return
    }
    if (++steps > MAX_STEPS) {
      overflowed = true
      return
    }
    let start = from
    while (used.has(keyOf(start, 0))) start += 1
    // 지나간 열에 설명되지 않은 칸이 남았으면 이 순서는 틀렸다.
    for (let col = from - 1; col < start; col += 1) {
      for (let row = 0; row < ROWS; row += 1) if (board.has(keyOf(col, row)) && !used.has(keyOf(col, row))) return
    }
    const placed: string[] = []
    let col = start
    let row = 0
    let turned = false
    while (isOpen(col, row, winner)) {
      used.add(keyOf(col, row))
      placed.push(keyOf(col, row))
      sequence.push(winner)
      const [lastCol, lastRow] = [col, row]
      if (!turned && row + 1 < ROWS && !used.has(keyOf(col, row + 1))) {
        row += 1
      } else {
        turned = true
        do col += 1
        while (used.has(keyOf(col, row)))
      }
      // 여기서 멈추면 이어질 칸은 다른 줄의 것이다. 뒤의 줄이 그 칸에 닿으려면 그 열의 맨 위에서 내려오는 수밖에 없다.
      const isLeft = isOpen(col, row, winner)
      const isReachable = col > lastCol && Array.from({ length: row }, (_, above) => above).every((above) => isOpen(col, above, winner))
      if (!isLeft || (row === lastRow && isReachable)) search(start + 1, winner === 'banker' ? 'player' : 'banker', sequence)
    }
    for (const key of placed) used.delete(key)
    sequence.length -= placed.length
  }

  const first = board.get(keyOf(0, 0))
  if (first) search(0, first, [])
  return !overflowed && sequences.length > 0 ? { ok: true, sequences } : { ok: false, reason: 'unreadable' }
}
