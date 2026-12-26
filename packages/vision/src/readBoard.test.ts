import { buildAskRoad, buildBigRoad, buildRoads } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { firstCandidates } from './crossCheck.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { isBlackFrame, readBoard } from './readBoard.ts'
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

  // 뱅커 위의 타이는 색이 번지면 흐려진다. 놓친 칸은 초록 기운(faintTie)으로 남아 후보 비교가 타이 자리로 참작한다.
  it.each([0.6, 0.63, 0.66, 0.7])('화면이 %s배로 작아 타이 표시를 놓쳐도 원래 순서를 후보에서 잃지 않는다', (scale) => {
    const rounds = roundsOf('BTPTBTPTBTPTBB')
    const panel = drawPanel(rounds, profile, { scale })
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]] as const) {
      const { frame, region } = placeInScreen(panel, { width: panel.width + 6, height: panel.height + 6 }, { x, y })
      const board = readBoard(smearColor(frame), region, profile)
      const missed = buildBigRoad(rounds).filter(({ col, row, tieCount }) => tieCount > 0 && !board.cells.some((cell) => cell.col === col && cell.row === row && cell.tieMark))
      // 놓친 타이 칸에는 초록 기운 표식이 남는다.
      for (const { col, row } of missed) expect(board.cells.find((cell) => cell.col === col && cell.row === row)?.faintTie, `${x},${y}`).toBe(true)
      const result = firstCandidates(board, profile)
      if (!result.ok) {
        expect(result.reason, `${x},${y}`).toBe('too-many-ties')
        continue
      }
      expect(result.candidates.map(toCode), `${x},${y}`).toContain('BTPTBTPTBTPTBB')
    }
  })

  // 반으로 줄인 화면에서는 뱅커 위의 타이가 초록 기운도 없이 사라져, 다른 칸에 쌓인 타이와 구별되지 않는다.
  it.each([
    [0.5, 0, 1, 'PBPBPPBPPTBBTP', 'ambiguous'],
    [0.5, 1, 0, 'PBPBPPBPPTBBTP', 'ambiguous'],
    [0.52, 2, 2, 'PBBPPPTPBBPPBTBPB', 'too-many-ties'],
  ] as const)('%s배로 아주 작은 화면에서 타이 표시가 사라져도 틀린 순서만 내놓지 않는다', (scale, x, y, code, answer) => {
    const panel = drawPanel(roundsOf(code), profile, { scale })
    const { frame, region } = placeInScreen(panel, { width: panel.width + 6, height: panel.height + 6 }, { x, y })
    const board = readBoard(smearColor(frame), region, profile)
    expect(board.cells.filter((cell) => cell.tieMark).length).toBeLessThan(board.counts?.tie ?? 0)
    const result = firstCandidates(board, profile)
    expect(result.ok ? result.status : result.reason).toBe(answer)
    if (result.ok) expect(result.candidates.map(toCode)).toContain(code)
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

  it('초록이 조금 비치는 칸이 있는데 집계의 타이가 다 보이지 않으면 흐려진 타이 후보를 함께 내놓는다', () => {
    const board = readBoard(drawPanel(roundsOf('BPTPBBPB'), profile, { cover: GREEN_TINGE }), FULL, profile)
    // 화면의 타이 표시는 1개인데 집계는 타이 2회: 하나는 어딘가에서 흐려졌다.
    const screen = { ...board, counts: { ...board.counts!, total: 9, tie: 2 } }
    const result = firstCandidates(screen, profile)
    expect(result.ok && result.candidates.map(toCode)).toContain('BTPTPBBPB')
    // 쌓인 타이로 본 후보(BPTTPBBPB)도 함께 내놓아 사용자가 고른다.
    expect(result.ok && result.candidates.map(toCode)).toContain('BPTTPBBPB')
    expect(result.ok && result.status).toBe('ambiguous')
  })

  it('연속 타이가 한 칸에 쌓여 타이 칸 수가 집계보다 적어도, 초록 기운만 비치는 칸을 의심하지 않는다', () => {
    const board = readBoard(drawPanel(roundsOf('BPTTPBBPB'), profile, { cover: GREEN_TINGE }), FULL, profile)
    expect(board.counts).toMatchObject({ total: 9, tie: 2 })
    const tinged = board.cells.find((cell) => cell.col === 0 && cell.row === 0)
    expect(tinged).toMatchObject({ tieMark: false, faintTie: true })
    // 쌓인 타이는 후보 자체에 들어 있으므로 집계 대 화면 비교로 신뢰도를 깎지 않는다.
    expect(board.minConfidence).toBeGreaterThan(0.9)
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
