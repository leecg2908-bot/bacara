import type { MainWinner, Winner } from '@scoreboard/core'
import { describe, expect, test } from 'vitest'
import { decodeBig, initialCandidates, matchingExtensions } from './match.ts'
import { DERIVED, LOOKBACK, cellKey, derivedSequence, drawBoard, layout } from './roads.ts'

const rounds = (text: string): Winner[] =>
  [...text].map((letter) => (letter === 'B' ? 'banker' : letter === 'P' ? 'player' : 'tie'))
const repeat = (letter: string, times: number) => letter.repeat(times)

function screenOf(sequence: readonly Winner[]) {
  const board = drawBoard(sequence)
  const derived = (name: (typeof DERIVED)[number]) =>
    new Map(layout(derivedSequence(board.runs, LOOKBACK[name])).map((cell) => [cellKey(cell.col, cell.row), cell.value]))
  return {
    big: new Map([...board.cells].map(([key, cell]) => [key, { winner: cell.winner, tie: cell.ties > 0 }])),
    counts: board.counts,
    derived: { eye: derived('eye'), small: derived('small'), cockroach: derived('cockroach') },
  }
}
const all = { counts: true, derived: true }

describe('배치', () => {
  test('B×8 P×8의 마지막 칸은 (4, 4)', () => {
    expect(layout(rounds(repeat('B', 8) + repeat('P', 8))).at(-1)).toMatchObject({ row: 4, col: 4 })
  })
})

describe('처음 연결', () => {
  const first = rounds(repeat('B', 8) + 'P' + repeat('B', 5))
  const second = rounds(repeat('B', 7) + 'P' + repeat('B', 6))

  test('그림이 같은 두 기록은 후보를 모두 돌려준다', () => {
    const found = decodeBig(screenOf(first).big).map((sequence) => sequence.join())
    expect(found).toContain(first.join())
    expect(found).toContain(second.join())
  })

  test('중국점까지 보면 원래 기록만 남는다', () => {
    expect(initialCandidates(screenOf(first), all)).toEqual([first])
    expect(initialCandidates(screenOf(second), all)).toEqual([second])
  })

  test('같은 칸에 타이가 두 번이면 위치를 추측하지 않는다', () => {
    expect(initialCandidates(screenOf(rounds('BPTTB')), all)).toEqual([])
  })
})

describe('이어서 대조', () => {
  const ledger = rounds('BPPTB')

  test.each(['', 'B', 'T', 'PB', 'TT', 'BTP', 'TPT'])('"%s"가 더 나온 화면을 찾는다', (added) => {
    expect(matchingExtensions(ledger, screenOf([...ledger, ...rounds(added)]), all)).toEqual([rounds(added)])
  })

  test('4판이 더 나온 화면은 맞는 후보가 없다', () => {
    expect(matchingExtensions(ledger, screenOf([...ledger, ...rounds('BPBP')]), all)).toEqual([])
  })

  test('집계 없이 대로만 보면 하나로 정할 수 없는 경우가 있다', () => {
    const tied = [...ledger, ...rounds('T')]
    expect(matchingExtensions(tied, screenOf(tied), { counts: false, derived: false }).length).toBeGreaterThan(1)
  })
})

test('무작위 슈를 그린 뒤 되돌리면 원래 순서가 항상 후보에 있다', () => {
  let seed = 20261223
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  for (let shoe = 0; shoe < 300; shoe += 1) {
    const sequence = Array.from({ length: 60 + Math.floor(random() * 26) }, (): MainWinner => (random() < 0.507 ? 'banker' : 'player'))
    const found = decodeBig(drawBoard(sequence).cells).map((candidate) => candidate.join())
    expect(found, `슈 ${shoe}: ${sequence.join()}`).toContain(sequence.join())
  }
})
