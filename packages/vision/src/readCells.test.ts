import { buildBigRoad } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { cropPanel } from './panel.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readCells } from './readCells.ts'
import { drawPanel, placeInScreen, roundsOf, smearColor } from './testing/drawPanel.ts'
import type { DrawOptions } from './testing/drawPanel.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const FULL = { x: 0, y: 0, width: 1, height: 1 }
const CODE = 'BPPPBPpPPPPBPbPBBPTPBBpPBTTBPPPP'
const read = (code: string, options?: DrawOptions) =>
  readCells(cropPanel(drawPanel(roundsOf(code), profile, options), FULL, profile.panelSize), profile)
const expected = (code: string) =>
  buildBigRoad(roundsOf(code)).map(({ col, row, value, tieCount, playerPair, bankerPair }) => ({
    col, row, winner: value, tieMark: tieCount > 0, playerPair, bankerPair,
  }))
const byPlace = (a: { col: number; row: number }, b: { col: number; row: number }) => a.col - b.col || a.row - b.row
const plain = ({ cells }: ReturnType<typeof readCells>) =>
  cells
    .map(({ col, row, winner, tieMark, playerPair, bankerPair }) => ({ col, row, winner, tieMark, playerPair, bankerPair }))
    .sort(byPlace)

describe('대로의 칸 판독', () => {
  it('승패, 타이, 페어를 자리와 함께 읽는다', () => {
    const result = read(CODE)
    expect(plain(result)).toEqual(expected(CODE).sort(byPlace))
    expect(result.minConfidence).toBeGreaterThan(0.9)
  })

  it('빈 로드 판은 칸이 없고 신뢰도가 높다', () => {
    const result = read('')
    expect(result.cells).toEqual([])
    expect(result.minConfidence).toBeGreaterThan(0.9)
  })

  // 낮은 신뢰도로 보면 타이를 놓치고, 다음 판에서 타이가 앞인지 뒤인지 알 수 없어 묻게 된다.
  it.each([
    ['T', 1], ['T', 1.3], ['T', 2], ['Tpb', 0.8], ['TTpb', 1], ['Tb', 1.5],
  ])('첫 결과 전의 타이만 있는 화면(%s, %s배)은 가려진 것으로 보지 않는다', (code, scale) => {
    const result = read(code, { scale })
    expect(result.cells).toEqual([])
    expect(result.minConfidence).toBeGreaterThan(0.9)
  })

  it.each(['T', 'Tp', 'Tb', 'Tpb', 'TTb'])('화면 공유로 색이 번져도 첫 결과 전의 타이(%s)를 뱅커나 플레이어로 보지 않는다', (code) => {
    for (const scale of [0.8, 1, 1.5]) {
      const panel = drawPanel(roundsOf(code), profile, { scale })
      // 2×2 화소의 어디에서 시작하느냐에 따라 번지는 모양이 다르다.
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const { frame, region } = placeInScreen(panel, { width: panel.width + 2, height: panel.height + 2 }, { x, y })
        const { cells, minConfidence } = readCells(cropPanel(smearColor(frame), region, profile.panelSize), profile)
        expect({ cells, isSure: minConfidence > 0.9 }, `${scale}배 ${x},${y}`).toEqual({ cells: [], isSure: true })
      }
    }
  })

  it.each([0.8, 1.3, 2, 3])('화면 크기가 %s배여도 같게 읽는다', (scale) => {
    expect(plain(read(CODE, { scale }))).toEqual(expected(CODE).sort(byPlace))
  })

  // 이보다 작으면 페어 점이 한두 화소뿐이라 믿을 수 없다. 승패와 타이는 읽는다.
  it('화면이 0.6배로 작아도 승패와 타이를 읽는다', () => {
    const withoutPairs = CODE.replaceAll(/[bp]/g, '')
    const ignorePairs = (cells: ReturnType<typeof plain>) => cells.map((cell) => ({ ...cell, playerPair: false, bankerPair: false }))
    expect(ignorePairs(plain(read(withoutPairs, { scale: 0.6 })))).toEqual(expected(withoutPairs).sort(byPlace))
  })

  // 고리와 색이 같은 점은 고리 조각과 비슷해서 가끔 틀린다. 틀린 페어를 적는 쪽이 놓치는 쪽보다 나쁘다.
  it('무작위 40슈에서 없는 페어를 보는 칸은 0.3%보다 적고, 있는 페어는 99% 넘게 읽는다', () => {
    const random = seeded(3)
    const seen = { none: 0, wrong: 0, pairs: 0, missed: 0 }
    for (let shoe = 0; shoe < 40; shoe += 1) {
      const code = [...toCode(randomShoe(random))].slice(0, 60).map((winner) => winner + (random() < 0.1 ? 'p' : '') + (random() < 0.1 ? 'b' : '')).join('')
      const cells = new Map(read(code, { scale: [1, 1.25, 1.5, 2][shoe % 4] }).cells.map((cell) => [`${cell.col}:${cell.row}`, cell]))
      for (const { col, row, ...drawn } of expected(code)) {
        for (const pair of ['playerPair', 'bankerPair'] as const) {
          const found = cells.get(`${col}:${row}`)?.[pair] ?? false
          seen[drawn[pair] ? 'pairs' : 'none'] += 1
          if (found && !drawn[pair]) seen.wrong += 1
          if (!found && drawn[pair]) seen.missed += 1
        }
      }
    }
    expect(seen.none).toBeGreaterThan(3000)
    expect(seen.wrong / seen.none).toBeLessThan(0.003)
    expect(seen.missed / seen.pairs).toBeLessThan(0.01)
  })

  it('큰 화면에서 정한 영역만 읽는다', () => {
    const { frame, region } = placeInScreen(drawPanel(roundsOf(CODE), profile, { scale: 1.4 }), { width: 1600, height: 900 }, { x: 311, y: 507 })
    expect(plain(readCells(cropPanel(frame, region, profile.panelSize), profile))).toEqual(expected(CODE).sort(byPlace))
  })
})

describe('믿을 수 없는 화면', () => {
  it('어둡게 바뀐 화면은 신뢰도가 낮다', () => {
    expect(read(CODE, { brightness: 0.4 }).minConfidence).toBeLessThan(0.6)
    expect(read(CODE, { brightness: 0.15 }).minConfidence).toBeLessThan(0.6)
  })

  it('검은 화면은 빈 로드 판으로 보지 않는다', () => {
    expect(read('', { brightness: 0 }).minConfidence).toBeLessThan(0.6)
  })

  it.each([
    ['밝은 창', [230, 230, 230]],
    ['회색 창', [90, 90, 96]],
    ['초록 창', [20, 150, 80]],
  ] as const)('%s이 칸을 가리면 신뢰도가 낮다', (_, color) => {
    expect(read(CODE, { cover: { x: 120, y: 40, width: 200, height: 90, color } }).minConfidence).toBeLessThan(0.6)
  })

  it('첫 칸을 초록으로 가리거나 다른 칸에 타이 표시만 있으면 신뢰도가 낮다', () => {
    const step = (profile.parts.main!.height * profile.panelSize.height) / 6
    const [x, y] = [profile.parts.main!.x * profile.panelSize.width, profile.parts.main!.y * profile.panelSize.height]
    const green = [0, 160, 60] as const
    expect(read('', { cover: { x, y, width: step, height: step, color: green } }).minConfidence).toBeLessThan(0.6)
    expect(read('', { cover: { x: x + 5 * step, y: y + 5, width: step, height: 4, color: green } }).minConfidence).toBeLessThan(0.9)
  })

  it('빈칸만 가려도 신뢰도가 낮고, 가려진 자리를 알려 준다', () => {
    const { cells, covered, minConfidence } = read(CODE, { cover: { x: 480, y: 60, width: 40, height: 40, color: [120, 120, 120] } })
    expect(minConfidence).toBeLessThan(0.6)
    expect(minConfidence).toBe(Math.min(...covered.map((cell) => cell.confidence)))
    // 판을 놓은 칸이나 멀쩡한 빈칸은 들어 있지 않다.
    const taken = new Set(cells.map(({ col, row }) => `${col}:${row}`))
    expect(covered.filter(({ col, row }) => taken.has(`${col}:${row}`))).toEqual([])
    expect(covered.length).toBeGreaterThan(1)
    expect(covered.length).toBeLessThan(20)
    expect(read(CODE).covered).toEqual([])
  })
})
