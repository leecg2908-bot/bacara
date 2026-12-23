import { buildBigRoad } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { cropPanel } from './panel.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readCells } from './readCells.ts'
import { drawPanel, placeInScreen, roundsOf } from './testing/drawPanel.ts'
import type { DrawOptions } from './testing/drawPanel.ts'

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

  it.each([0.8, 1.3, 2, 3])('화면 크기가 %s배여도 같게 읽는다', (scale) => {
    expect(plain(read(CODE, { scale }))).toEqual(expected(CODE).sort(byPlace))
  })

  // 이보다 작으면 페어 점이 한두 화소뿐이라 믿을 수 없다. 승패와 타이는 읽는다.
  it('화면이 0.6배로 작아도 승패와 타이를 읽는다', () => {
    const withoutPairs = CODE.replaceAll(/[bp]/g, '')
    const ignorePairs = (cells: ReturnType<typeof plain>) => cells.map((cell) => ({ ...cell, playerPair: false, bankerPair: false }))
    expect(ignorePairs(plain(read(withoutPairs, { scale: 0.6 })))).toEqual(expected(withoutPairs).sort(byPlace))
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

  it('빈칸만 가려도 신뢰도가 낮다', () => {
    expect(read(CODE, { cover: { x: 480, y: 60, width: 40, height: 40, color: [120, 120, 120] } }).minConfidence).toBeLessThan(0.6)
  })
})
