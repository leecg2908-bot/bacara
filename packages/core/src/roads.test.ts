// nine-road-baccarat-lab(MIT)의 src/game/roads.test.ts에서 옮기고 배치 수정 테스트를 더했다.
import { describe, expect, it } from 'vitest'
import { buildBeadPlate, buildBigRoad, buildDerivedRoad, buildRoads, deriveRoadSequence } from './roads.ts'
import type { RoadInput, Winner } from './types.ts'

const LETTERS: Record<string, Winner> = { B: 'banker', P: 'player', T: 'tie' }

/** 'BBP'처럼 적은 순서를 판 목록으로 바꾼다. */
function rounds(text: string): RoadInput[] {
  return [...text].map((letter, index) => {
    const winner = LETTERS[letter]
    if (!winner) throw new Error(`알 수 없는 글자: ${letter}`)
    return { id: `round-${index + 1}`, winner, playerPair: false, bankerPair: false }
  })
}
const B = (times: number) => 'B'.repeat(times)
const P = (times: number) => 'P'.repeat(times)
const positions = (cells: ReadonlyArray<{ row: number; col: number }>) => cells.map(({ row, col }) => [row, col])

describe('구슬판', () => {
  it('위에서 아래로 6칸을 채운 뒤 오른쪽으로 간다', () => {
    expect(positions(buildBeadPlate(rounds('BPTBPTB')))).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [0, 1]])
  })
})

describe('대로', () => {
  it('같은 결과는 아래로 쌓고 바뀌면 다음 열에서 시작한다', () => {
    const cells = buildBigRoad(rounds('BBBPPB'))
    expect(cells.map(({ row, col, value }) => [row, col, value])).toEqual([
      [0, 0, 'banker'],
      [1, 0, 'banker'],
      [2, 0, 'banker'],
      [0, 1, 'player'],
      [1, 1, 'player'],
      [0, 2, 'banker'],
    ])
  })

  it('6칸을 넘으면 오른쪽으로 꺾는다', () => {
    expect(positions(buildBigRoad(rounds(B(8))).slice(-3))).toEqual([[5, 0], [5, 1], [5, 2]])
  })

  it('꺾인 줄은 아래가 비어 있어도 다시 내려가지 않는다', () => {
    const cells = buildBigRoad(rounds(B(8) + P(8)))
    expect(positions(cells.slice(8))).toEqual([[0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [4, 2], [4, 3], [4, 4]])
  })

  it('앞줄의 꼬리에 맨 위 칸이 막히면 다음 빈 열에서 시작한다', () => {
    // 여섯 줄이 차례로 한 칸씩 높게 꺾여 마지막 줄의 꼬리가 맨 위까지 올라온다.
    const cells = buildBigRoad(rounds(B(12) + P(11) + B(10) + P(9) + B(8) + P(7) + B(1)))
    expect(cells.at(-1)).toMatchObject({ row: 0, col: 12, value: 'banker' })
    expect(new Set(positions(cells).map(String)).size).toBe(cells.length)
  })

  it('두 판이 같은 칸에 놓이지 않는다', () => {
    for (let first = 1; first <= 9; first += 1) {
      for (let second = 1; second <= 9; second += 1) {
        for (let third = 1; third <= 9; third += 1) {
          const text = B(first) + P(second) + B(third) + P(9) + B(9)
          const cells = positions(buildBigRoad(rounds(text)))
          expect(new Set(cells.map(String)).size, text).toBe(cells.length)
        }
      }
    }
  })

  it('타이와 타이 판의 페어를 마지막 칸에 겹쳐 표시한다', () => {
    const input = rounds('TTBTP')
    const [first] = input
    if (first) first.playerPair = true
    const cells = buildBigRoad(input)
    expect(cells).toHaveLength(2)
    expect(cells[0]).toMatchObject({ value: 'banker', tieCount: 3, playerPair: true, bankerPair: false })
    expect(cells[0]?.roundIds).toEqual(['round-1', 'round-2', 'round-3', 'round-4'])
    expect(cells[1]).toMatchObject({ tieCount: 0, playerPair: false, roundIds: ['round-5'] })
  })

  it('아직 뱅커나 플레이어가 없으면 타이만 첫 칸에 표시한다', () => {
    expect(buildBigRoad(rounds('TT'))).toEqual([
      { row: 0, col: 0, value: 'tie', sourceIndex: 0, tieCount: 2, playerPair: false, bankerPair: false, roundIds: ['round-1', 'round-2'] },
    ])
  })
})

describe('중국점', () => {
  it.each([
    ['BPB', ['red']],
    ['BBPP', ['red']],
    ['BBPPP', ['red', 'blue']],
    ['BBPPPP', ['red', 'blue', 'red']],
  ])('대안로 %s', (text, expected) => {
    expect(deriveRoadSequence(rounds(text), 1)).toEqual(expected)
  })

  it.each([1, 2, 3] as const)('거리 %i은 비교할 열이 생기면 시작한다', (lookback) => {
    const columns = (count: number) => 'BPBPB'.slice(0, count)
    const last = columns(lookback + 1).at(-1) ?? ''
    expect(deriveRoadSequence(rounds(columns(lookback + 1)), lookback)).toEqual([])
    expect(deriveRoadSequence(rounds(columns(lookback + 1) + last), lookback)).toEqual(['blue'])
    expect(deriveRoadSequence(rounds(columns(lookback + 2)), lookback)).toEqual(['red'])
  })

  it('타이는 결과를 바꾸지 않는다', () => {
    for (const lookback of [1, 2, 3] as const) {
      expect(deriveRoadSequence(rounds('TBTTPTBBTPPBPT'), lookback)).toEqual(deriveRoadSequence(rounds('BPBBPPBP'), lookback))
    }
  })

  it('대로와 같은 배치 규칙을 쓴다', () => {
    // 길이가 같은 열이 이어지면 대안로는 모두 빨강이라 한 줄로 꺾인다.
    const cells = buildDerivedRoad(rounds('BP'.repeat(5)), 1)
    expect(cells.every((cell) => cell.value === 'red')).toBe(true)
    expect(positions(cells.slice(-3))).toEqual([[5, 0], [5, 1], [5, 2]])
  })
})

describe('buildRoads', () => {
  it('로드 5개를 한 번에 만들고 입력을 바꾸지 않는다', () => {
    const input = Object.freeze(rounds('BPPTBBPB').map((round) => Object.freeze(round)))
    expect(buildRoads(input)).toEqual({
      beadPlate: buildBeadPlate(input),
      bigRoad: buildBigRoad(input),
      eye: buildDerivedRoad(input, 1),
      small: buildDerivedRoad(input, 2),
      cockroach: buildDerivedRoad(input, 3),
    })
  })

  it('빈 슈는 모두 비어 있다', () => {
    expect(buildRoads([])).toEqual({ beadPlate: [], bigRoad: [], eye: [], small: [], cockroach: [] })
  })
})
