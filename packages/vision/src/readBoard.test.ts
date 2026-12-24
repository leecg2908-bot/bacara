import { buildAskRoad, buildBigRoad, buildRoads } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { firstCandidates } from './crossCheck.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { isBlackFrame, readBoard } from './readBoard.ts'
import { readCells } from './readCells.ts'
import { matchDigit } from './readCounts.ts'
import { MIN_CONFIDENCE } from './reconcile.ts'
import { drawPanel, placeInScreen, roundsOf, smearColor } from './testing/drawPanel.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const FULL = { x: 0, y: 0, width: 1, height: 1 }
const CODE = 'BPPPBPPPPPBPPBBPTPBBPBPBBBPPP'
/** 첫 칸의 고리 안에 놓는 초록 세 화소. 작은 화면에서 흐려진 타이도 이 정도로 보인다. */
const GREEN_TINGE = { x: 14, y: 50, width: 3, height: 1, color: [20, 150, 80] as const }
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
    // 밝기가 고른 조각에서 부동소수점 오차로 분산이 음수가 돼도 NaN이 임계값을 통과해 0으로 읽히지 않는다.
    for (let step = 0; step <= 100; step += 1) {
      expect(matchDigit(Array<number>(140).fill(step / 100), profile.digits)).toBeNull()
    }
  })

  // 뱅커 위의 타이는 색이 번지면 흐려진다. 놓친 줄 모르면 다른 칸의 연속 타이로 적는다.
  it.each([0.6, 0.63, 0.66, 0.7])('화면이 %s배로 작아 타이 표시를 놓치면 그 칸을 확신하지 않는다', (scale) => {
    const rounds = roundsOf('BTPTBTPTBTPTBB')
    const panel = drawPanel(rounds, profile, { scale })
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]] as const) {
      const { frame, region } = placeInScreen(panel, { width: panel.width + 6, height: panel.height + 6 }, { x, y })
      const { cells } = readBoard(smearColor(frame), region, profile)
      const missed = buildBigRoad(rounds).filter(({ col, row, tieCount }) => tieCount > 0 && !cells.some((cell) => cell.col === col && cell.row === row && cell.tieMark))
      for (const { col, row } of missed) expect(cells.find((cell) => cell.col === col && cell.row === row)?.confidence, `${x},${y}`).toBeLessThan(MIN_CONFIDENCE)
    }
  })

  it.each([0.65, 0.7, 0.75])('%s배로 작은 화면에서도 뱅커와 플레이어 위의 타이를 모두 읽는다', (scale) => {
    const rounds = roundsOf('BTPTBTPTBTPTBB')
    const panel = drawPanel(rounds, profile, { scale })
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]] as const) {
      const { frame, region } = placeInScreen(panel, { width: panel.width + 6, height: panel.height + 6 }, { x, y })
      const { cells, minConfidence } = readBoard(smearColor(frame), region, profile)
      const ties = buildBigRoad(rounds).filter(({ tieCount }) => tieCount > 0).map(({ col, row }) => `${col}:${row}`)
      expect(cells.filter((cell) => cell.tieMark).map(({ col, row }) => `${col}:${row}`), `${x},${y}`).toEqual(ties)
      expect(minConfidence, `${x},${y}`).toBeGreaterThanOrEqual(MIN_CONFIDENCE)
    }
  })

  it.each([0.8, 1, 1.5])('%s배 화면에서 세 자리 판 수를 읽는다', (scale) => {
    for (const total of [100, 105, 108, 112]) {
      const rounds = roundsOf('BP'.repeat(56).slice(0, total))
      const { frame, region } = placeInScreen(drawPanel(rounds, profile, { scale, scrolled: total - profile.columns }), { width: 1000, height: 300 }, { x: 10, y: 12 })
      expect(readBoard(smearColor(frame), region, profile).counts?.total, String(total)).toBe(total)
    }
  })

  it('다른 칸에 초록이 조금 비쳐도 집계의 타이가 모두 보이면 확신한다', () => {
    const board = readBoard(drawPanel(roundsOf('BPTPBBPB'), profile, { cover: GREEN_TINGE }), FULL, profile)
    expect(board.counts?.tie).toBe(1)
    expect(board.minConfidence).toBeGreaterThan(0.9)
  })

  it('초록이 조금 비치는 칸이 있는데 집계의 타이가 다 보이지 않으면 확신하지 않는다', () => {
    const panel = drawPanel(roundsOf('BPTPBBPB'), profile, { cover: GREEN_TINGE })
    expect(readCells(panel, profile, 2).minConfidence).toBeLessThan(MIN_CONFIDENCE)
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
