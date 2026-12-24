import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { BoardSnapshot } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import { describe, expect, it } from 'vitest'
import type { CellFix } from '../state/types.ts'
import { createCellFixes } from './cellFixes.ts'

const profile = { ...SCREEN_PROFILES[0]!, columns: 6 }
const boardOf = (code: string) => look(winnersOf(code), profile)
const cellAt = (board: BoardSnapshot, col: number, row: number) => board.cells.find((cell) => cell.col === col && cell.row === row)
const misread = (board: BoardSnapshot, col: number, row: number, winner: 'banker' | 'player', confidence = 0.7): BoardSnapshot => ({
  ...board,
  minConfidence: confidence,
  cells: board.cells.map((cell) => (cell.col === col && cell.row === row ? { ...cell, winner, confidence } : cell)),
})
const fix = (patch: Partial<CellFix>): CellFix => ({ col: 0, row: 0, winner: 'player', tieMark: false, playerPair: false, bankerPair: false, ...patch })

describe('고친 칸', () => {
  it('판이 늘어나도 같은 오독을 계속 고친다', () => {
    const fixes = createCellFixes()
    fixes.add(fix({ col: 1, row: 1 }), misread(boardOf('BPPB'), 1, 1, 'banker'))
    const later = fixes.apply(misread(boardOf('BPPBPPB'), 1, 1, 'banker'))
    expect(cellAt(later, 1, 1)).toEqual({ col: 1, row: 1, winner: 'player', tieMark: false, playerPair: false, bankerPair: false, confidence: 1 })
    expect(later.minConfidence).toBe(1)
    expect([fixes.has({ col: 1, row: 1 }), fixes.has({ col: 0, row: 0 })]).toEqual([true, false])
  })

  it('가려진 빈칸이 남아 있으면 흐린 칸을 고쳐도 다 읽은 것으로 보지 않는다', () => {
    const fixes = createCellFixes()
    const wrong = misread(boardOf('BPPB'), 1, 1, 'banker', 0.2)
    wrong.covered = [{ col: 3, row: 1, confidence: 0.2 }, { col: 4, row: 1, confidence: 0.4 }]
    fixes.add(fix({ col: 1, row: 1 }), wrong)
    expect(fixes.apply(wrong).minConfidence).toBe(0.2)
    // 사용자가 비어 있다고 확인하거나 판을 넣은 칸은 더 의심하지 않는다.
    fixes.add(fix({ col: 3, row: 1, winner: null }), wrong)
    expect(fixes.apply(wrong)).toMatchObject({ minConfidence: 0.4, covered: [{ col: 4, row: 1 }] })
    fixes.add(fix({ col: 4, row: 1 }), wrong)
    expect(fixes.apply(wrong)).toMatchObject({ minConfidence: 1, covered: [] })
  })

  it('한 장만 바르게 읽혀도 다음 오독을 다시 고친다', () => {
    const fixes = createCellFixes()
    const wrong = misread(boardOf('BPPB'), 1, 1, 'banker')
    fixes.add(fix({ col: 1, row: 1 }), wrong)
    expect(cellAt(fixes.apply(boardOf('BPPB')), 1, 1)?.winner).toBe('player')
    expect(cellAt(fixes.apply(wrong), 1, 1)?.winner).toBe('player')
  })

  it('없는 칸을 넣고 있는 칸을 비울 수 있다', () => {
    const fixes = createCellFixes()
    const board = boardOf('BPPB')
    fixes.add(fix({ col: 3, row: 0 }), board)
    fixes.add(fix({ col: 1, row: 1, winner: null }), board)
    const fixed = fixes.apply(board)
    expect([cellAt(fixed, 3, 0)?.winner, cellAt(fixed, 1, 1)]).toEqual(['player', undefined])
    // 넣은 칸에 화면의 판이 나타나면 화면을 따른다.
    expect(cellAt(fixes.apply({ ...board, cells: [...board.cells, { ...board.cells[0]!, col: 3, row: 0, winner: 'banker' }] }), 3, 0)?.winner).toBe('banker')
  })

  it('고친 뒤에 나온 타이 표시는 화면을 따른다', () => {
    const fixes = createCellFixes()
    fixes.add(fix({ col: 1, row: 0, playerPair: true }), boardOf('BPB'))
    expect(cellAt(fixes.apply(boardOf('BPB')), 1, 0)).toMatchObject({ playerPair: true, tieMark: false })
    const tied = { ...boardOf('BPB'), cells: boardOf('BPB').cells.map((cell) => (cell.col === 1 ? { ...cell, tieMark: true } : cell)) }
    expect(cellAt(fixes.apply(tied), 1, 0)).toMatchObject({ playerPair: true, tieMark: true })
  })

  it('열이 밀리면 옆 열에 잘못 적용하지 않고 잊는다', () => {
    // 열마다 색이 번갈아 나오므로, 한 열이 밀리면 잘못 읽었던 색과 같은 색이 그 자리에 온다.
    const before = 'BPBPBP'
    for (let col = 0; col < 6; col += 1) {
      const fixes = createCellFixes()
      const actual = cellAt(boardOf(before), col, 0)!.winner as 'banker' | 'player'
      const wrong = actual === 'banker' ? 'player' : 'banker'
      fixes.add(fix({ col, winner: actual }), misread(boardOf(before), col, 0, wrong))
      expect(fixes.apply(boardOf(`${before}B`))).toEqual(boardOf(`${before}B`))
      expect(fixes.has({ col, row: 0 })).toBe(false)
    }
  })

  it.each(['B', ''])('화면에 있던 칸을 모두 고쳐 견줄 칸이 없어도(%s) 판 수가 줄면 새 슈이므로 잊는다', (seen) => {
    const fixes = createCellFixes()
    // 첫 판의 칸을 아예 읽지 못하면 집계만 보인다.
    const first = { ...boardOf('B'), cells: boardOf(seen).cells }
    fixes.add(fix({ winner: 'banker', bankerPair: true }), first)
    expect(cellAt(fixes.apply(first), 0, 0)).toMatchObject({ winner: 'banker', bankerPair: true })
    expect(fixes.apply(boardOf(''))).toEqual(boardOf(''))
    expect(cellAt(fixes.apply(boardOf('B')), 0, 0)).toMatchObject({ winner: 'banker', bankerPair: false })
  })

  it('가려져서 읽지 못한 장면만 보고 잊지는 않는다', () => {
    const fixes = createCellFixes()
    const wrong = misread(boardOf('BPPB'), 1, 1, 'banker')
    fixes.add(fix({ col: 1, row: 1 }), wrong)
    fixes.apply({ ...boardOf(''), counts: null })
    fixes.apply({ ...boardOf(''), minConfidence: 0.2 })
    expect(cellAt(fixes.apply(wrong), 1, 1)?.winner).toBe('player')
    fixes.apply(boardOf(''))
    expect(fixes.has({ col: 1, row: 1 })).toBe(false)
  })

  it('판 수는 그대로인데 칸만 사라지면 어두운 창에 가려진 것이므로 잊지 않는다', () => {
    const fixes = createCellFixes()
    const wrong = misread(boardOf('BPPB'), 1, 1, 'banker')
    fixes.add(fix({ col: 1, row: 1 }), wrong)
    fixes.apply({ ...wrong, cells: [] })
    fixes.apply({ ...wrong, cells: wrong.cells.slice(0, 1) })
    expect(cellAt(fixes.apply(wrong), 1, 1)?.winner).toBe('player')
  })

  it('판이 늘어난 뒤에 새 슈가 나오면, 고칠 때보다 판이 많아도 잊는다', () => {
    const fixes = createCellFixes()
    fixes.add(fix({ col: 1, row: 1 }), misread(boardOf('BPPBB'), 1, 1, 'banker'))
    fixes.apply(misread(boardOf('BPPBBPPPBB'), 1, 1, 'banker'))
    fixes.apply(boardOf('TTTTTTB'))
    expect(fixes.has({ col: 1, row: 1 })).toBe(false)
  })

  it('다른 자리를 읽어 보는 동안에는 맞지 않아도 잊지 않는다', () => {
    const fixes = createCellFixes()
    const wrong = misread(boardOf('BPPB'), 1, 1, 'banker')
    fixes.add(fix({ col: 1, row: 1 }), wrong)
    expect(fixes.apply(boardOf('PBPBPBPB'), true)).toEqual(boardOf('PBPBPBPB'))
    expect(fixes.apply(boardOf(''), true)).toEqual(boardOf(''))
    expect(cellAt(fixes.apply(wrong), 1, 1)?.winner).toBe('player')
  })
})
