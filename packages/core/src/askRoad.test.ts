import { describe, expect, it } from 'vitest'
import { buildAskRoad } from './askRoad.ts'
import { buildDerivedRoad, deriveRoadSequence } from './roads.ts'
import type { AskRoadOutcome, RoadInput, Winner } from './types.ts'

const LETTERS: Record<string, Winner> = { B: 'banker', P: 'player', T: 'tie' }
const rounds = (text: string): RoadInput[] =>
  [...text].map((letter, index) => ({ id: `r${index}`, winner: LETTERS[letter] ?? 'tie', playerPair: false, bankerPair: false }))

const NONE: AskRoadOutcome = { eye: null, small: null, cockroach: null }
const ROADS = [['eye', 1], ['small', 2], ['cockroach', 3]] as const
const SAMPLES = ['', 'T', 'B', 'BB', 'BP', 'BPP', 'BPPP', 'BBPPB', 'BPBPBPBP', 'BBBPPBPPPPPPPBBT', 'BPPPBPPPPPBPTPBBPP']

describe('問路', () => {
  it('비교할 줄이 부족하면 아무 색도 없다', () => {
    for (const text of ['', 'T', 'B', 'BBBB']) {
      const { banker, player } = buildAskRoad(rounds(text))
      expect({ banker, player }, text).toEqual({ banker: NONE, player: NONE })
    }
  })

  it.each([
    ['BP', 'eye'],
    ['BPB', 'small'],
    ['BPBP', 'cockroach'],
  ] as const)('대로가 %s이면 %s부터 표시한다', (text, road) => {
    const names = ['eye', 'small', 'cockroach'] as const
    const shown = names.slice(0, names.indexOf(road) + 1)
    const { banker, player } = buildAskRoad(rounds(text))
    for (const name of names) {
      expect(banker[name] !== null, `뱅커 ${name}`).toBe(shown.includes(name))
      expect(player[name] !== null, `플레이어 ${name}`).toBe(shown.includes(name))
    }
  })

  it('뱅커와 플레이어의 색은 항상 반대이거나 둘 다 없다', () => {
    for (const text of SAMPLES) {
      const { banker, player } = buildAskRoad(rounds(text))
      for (const [name] of ROADS) {
        if (banker[name] === null) expect(player[name], text).toBeNull()
        else expect(player[name], text).toBe(banker[name] === 'red' ? 'blue' : 'red')
      }
    }
  })

  it('타이를 추가해도 바뀌지 않는다', () => {
    for (const text of SAMPLES) expect(buildAskRoad(rounds(`${text}TT`)), text).toEqual(buildAskRoad(rounds(text)))
  })

  it('실제로 그 결과를 넣었을 때 생기는 칸과 색, 위치가 같다', () => {
    for (const text of SAMPLES) {
      const ask = buildAskRoad(rounds(text))
      for (const [winner, letter] of [['banker', 'B'], ['player', 'P']] as const) {
        for (const [name, lookback] of ROADS) {
          const after = rounds(text + letter)
          const grew = deriveRoadSequence(after, lookback).length > deriveRoadSequence(rounds(text), lookback).length
          const cell = grew ? buildDerivedRoad(after, lookback).at(-1) : undefined
          expect(ask[winner][name], `${text} ${winner} ${name}`).toBe(cell?.value ?? null)
          expect(ask.previewCells[winner][name], `${text} ${winner} ${name}`).toEqual(cell ? { row: cell.row, col: cell.col } : null)
        }
      }
    }
  })

  it('입력을 바꾸지 않는다', () => {
    const input = Object.freeze(rounds('BPPB').map((round) => Object.freeze(round)))
    expect(() => buildAskRoad(input)).not.toThrow()
  })
})
