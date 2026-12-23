import { buildAskRoad, buildRoads } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { firstCandidates } from './crossCheck.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { isBlackFrame, readBoard } from './readBoard.ts'
import { drawPanel, placeInScreen, roundsOf } from './testing/drawPanel.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const FULL = { x: 0, y: 0, width: 1, height: 1 }
const CODE = 'BPPPBPPPPPBPPBBPTPBBPBPBBBPPP'
const inOrder = <T extends { col: number; row: number }>(cells: readonly T[]) => [...cells].sort((a, b) => a.col - b.col || a.row - b.row)

describe('로드 판 전체 판독', () => {
  it('집계, 중국점, 問路를 읽는다', () => {
    const rounds = roundsOf(CODE)
    const board = readBoard(drawPanel(rounds, profile, { scale: 1.5 }), FULL, profile)
    expect(board.counts).toEqual({ total: 29, banker: 11, player: 17, tie: 1 })
    const roads = buildRoads(rounds)
    for (const name of ['eye', 'small', 'cockroach'] as const) {
      expect(board.derived?.[name], name).toEqual(inOrder(roads[name]).map(({ col, row, value }) => ({ col, row, color: value })))
    }
    const { banker, player } = buildAskRoad(rounds)
    expect(board.askRoad).toEqual({ banker, player })
  })

  it('화면이 조금 어두워도 중국점과 問路까지 같게 읽는다', () => {
    const [bright, dim] = [1, 0.8].map((brightness) => readBoard(drawPanel(roundsOf(CODE), profile, { brightness }), FULL, profile))
    expect({ ...dim, cells: [], minConfidence: 0 }).toEqual({ ...bright, cells: [], minConfidence: 0 })
  })

  it('집계가 가려지면 틀린 숫자 대신 null을 돌려준다', () => {
    expect(readBoard(drawPanel(roundsOf(CODE), profile, { hideCounts: true }), FULL, profile).counts).toBeNull()
    const cover = { x: 100, y: 6, width: 40, height: 24, color: [13, 10, 10] as const }
    expect(readBoard(drawPanel(roundsOf(CODE), profile, { cover }), FULL, profile).counts).toBeNull()
  })

  it('무작위 화면 200장을 그린 뒤 읽으면 원래 순서가 후보에 있다', () => {
    const seed = 42
    const random = seeded(seed)
    let answered = 0
    for (let index = 0; index < 200; index += 1) {
      const winners = randomShoe(random).slice(0, Math.floor(random() * 60))
      const scale = 0.8 + random() * 1.4
      const { frame, region } = placeInScreen(drawPanel(roundsOf(toCode(winners)), profile, { scale }), { width: 1500, height: 500 }, { x: 40, y: 60 })
      const result = firstCandidates(readBoard(frame, region, profile), profile)
      const context = `시드 ${seed}, ${index}번째, ${scale.toFixed(2)}배: ${toCode(winners)}`
      if (!result.ok) {
        expect(result.reason, context).toBe('too-many-ties')
        continue
      }
      answered += 1
      expect(result.candidates.map(toCode), context).toContain(toCode(winners))
    }
    expect(answered).toBeGreaterThan(150)
  }, 60_000)
})

describe('검은 화면', () => {
  it('캡처가 막힌 검은 화면을 알아낸다', () => {
    const black = { width: 320, height: 180, data: new Uint8ClampedArray(320 * 180 * 4) }
    expect(isBlackFrame(black)).toBe(true)
  })

  it('어두운 테마의 로드 판은 검은 화면이 아니다', () => {
    expect(isBlackFrame(drawPanel([], profile))).toBe(false)
    expect(isBlackFrame(drawPanel(roundsOf(CODE), profile))).toBe(false)
  })
})
