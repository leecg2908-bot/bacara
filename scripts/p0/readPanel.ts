// P0 시험용 판독. 위치와 색 기준은 샘플 영상 하나에 맞춘 값이다.
import type { AskRoadResult, DerivedRoadName, MainWinner, RoadColor } from '@scoreboard/core'
import type { BoardCounts } from '@scoreboard/vision'
import { DERIVED, ROWS, cellKey } from './roads.ts'

/** 592×1280 화면에서 로드 판이 있는 영역 */
export const PANEL = { x: 0, y: 905, width: 592, height: 170 }

export type Rgb = [red: number, green: number, blue: number]
export interface Panel {
  at: number
  pixels: Buffer
}

export interface PanelReading {
  at: number
  big: Map<string, { winner: MainWinner; tie: boolean }>
  bead: Array<MainWinner | null>
  derived: Record<DerivedRoadName, Map<string, RoadColor>>
  ask: AskRoadResult
  counts: BoardCounts | null
}

const pixel = (panel: Panel, x: number, y: number): Rgb => {
  const at = (y * PANEL.width + x) * 3
  return [panel.pixels[at] ?? 0, panel.pixels[at + 1] ?? 0, panel.pixels[at + 2] ?? 0]
}

interface Hues {
  red(color: Rgb): boolean
  blue(color: Rgb): boolean
}
const strong: Hues = {
  red: ([r, g, b]) => r > 95 && r - g > 55 && r - b > 45,
  blue: ([r, g, b]) => b > 110 && b - r > 50 && b - g > 25,
}
const soft: Hues = {
  red: ([r, g, b]) => r - g > 28 && r - b > 22 && r > 60,
  blue: ([r, g, b]) => b - r > 28 && b - g > 8 && b > 70,
}
const vivid: Hues = {
  red: ([r, g, b]) => r > 205 && g < 90 && b < 90,
  blue: ([r, g, b]) => b > 205 && g > 80 && r < 120,
}
const isGreen = ([r, g, b]: Rgb) => g > 70 && g - r > 25 && g - b > 15

function count(panel: Panel, cx: number, cy: number, rx: number, ry: number, hues: Hues) {
  let red = 0
  let blue = 0
  let green = 0
  for (let y = Math.max(0, Math.round(cy - ry)); y <= Math.min(PANEL.height - 1, Math.round(cy + ry)); y += 1) {
    for (let x = Math.max(0, Math.round(cx - rx)); x <= Math.min(PANEL.width - 1, Math.round(cx + rx)); x += 1) {
      const color = pixel(panel, x, y)
      if (hues.red(color)) red += 1
      if (hues.blue(color)) blue += 1
      if (isGreen(color)) green += 1
    }
  }
  return { red, blue, green }
}

const BIG = { x: 15.6, y: 50.2, step: 13.27, columns: 41, radius: 5.5, minimum: 12, tieMinimum: 8 }
const SMALL = { y: 133, step: 6.63, columns: 26, radius: 2.6 }
const SMALL_X: Record<DerivedRoadName, { x: number; minimum: number }> = {
  eye: { x: 12.4, minimum: 5 },
  small: { x: 198, minimum: 8 },
  cockroach: { x: 383.3, minimum: 3 },
}
const ASK_X: Record<MainWinner, readonly [number, number, number]> = {
  player: [378, 403, 428],
  banker: [511, 537, 563],
}

function readBig(panel: Panel): PanelReading['big'] {
  const cells: PanelReading['big'] = new Map()
  for (let col = 0; col < BIG.columns; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const x = BIG.x + col * BIG.step
      const y = BIG.y + row * BIG.step
      const { red, blue, green } = count(panel, x, y, BIG.radius, BIG.radius, strong)
      if (Math.max(red, blue) < BIG.minimum) continue
      cells.set(cellKey(col, row), { winner: red > blue ? 'banker' : 'player', tie: green >= BIG.tieMinimum })
    }
  }
  return cells
}

function readDerived(panel: Panel, name: DerivedRoadName): Map<string, RoadColor> {
  const cells = new Map<string, RoadColor>()
  const { x, minimum } = SMALL_X[name]
  for (let col = 0; col < SMALL.columns; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const { red, blue } = count(panel, x + col * SMALL.step, SMALL.y + row * SMALL.step, SMALL.radius, SMALL.radius, soft)
      if (Math.max(red, blue) >= minimum) cells.set(cellKey(col, row), red > blue ? 'red' : 'blue')
    }
  }
  return cells
}

function readAsk(panel: Panel): AskRoadResult {
  const color = (x: number): RoadColor | null => {
    const { red, blue } = count(panel, x, 18, 9, 10, vivid)
    return Math.max(red, blue) < 8 ? null : red > blue ? 'red' : 'blue'
  }
  const outcome = (winner: MainWinner) => {
    const [eye, small, cockroach] = ASK_X[winner]
    return { eye: color(eye), small: color(small), cockroach: color(cockroach) }
  }
  return { banker: outcome('banker'), player: outcome('player') }
}

const readBead = (panel: Panel): PanelReading['bead'] =>
  Array.from({ length: ROWS }, (_, row) => {
    const { red, blue } = count(panel, 575.5, 53.8 + row * 20.9, 8, 8, soft)
    return Math.max(red, blue) < 80 ? null : red > blue ? 'banker' : 'player'
  })

// ---- 집계 숫자

const NUMBER_AREAS: Record<keyof BoardCounts, readonly [from: number, to: number]> = {
  total: [22, 50],
  player: [89, 122],
  banker: [157, 190],
  tie: [226, 250],
}
const DIGIT = { top: 8, bottom: 28, width: 11, height: 15 }

export type Glyph = readonly number[]
export type DigitTemplates = ReadonlyArray<{ digit: number; glyph: Glyph }>

/** 밝은 세로줄이 이어진 구간을 숫자 하나로 보고, 밝기를 정규화한 고정 크기로 옮긴다. */
export function glyphs(panel: Panel, area: keyof BoardCounts): Glyph[] {
  const [from, to] = NUMBER_AREAS[area]
  const light = (x: number, y: number) => Math.min(...pixel(panel, x, y))
  let peak = 0
  for (let y = DIGIT.top; y <= DIGIT.bottom; y += 1) for (let x = from; x <= to; x += 1) peak = Math.max(peak, light(x, y))
  if (peak < 90) return []
  const threshold = peak * 0.35
  const found: Array<{ x0: number; x1: number; y0: number; y1: number }> = []
  let open: (typeof found)[number] | null = null
  for (let x = from; x <= to; x += 1) {
    const rows: number[] = []
    for (let y = DIGIT.top; y <= DIGIT.bottom; y += 1) if (light(x, y) > threshold) rows.push(y)
    const [first] = rows
    const last = rows.at(-1)
    if (first === undefined || last === undefined) {
      open = null
      continue
    }
    if (!open) found.push((open = { x0: x, x1: x, y0: first, y1: last }))
    open.x1 = x
    open.y0 = Math.min(open.y0, first)
    open.y1 = Math.max(open.y1, last)
  }
  return found
    .filter((box) => box.y1 - box.y0 >= 8)
    .map((box) =>
      Array.from({ length: DIGIT.width * DIGIT.height }, (_, index) => {
        const x = box.x0 + (index % DIGIT.width)
        const y = box.y0 + Math.floor(index / DIGIT.width)
        return x > box.x1 || y > box.y1 ? 0 : light(x, y) / peak
      }),
    )
}

/** 가장 비슷한 숫자를 고른다. 비슷한 정도가 낮거나 둘째 후보와 가까우면 읽지 못한 것으로 본다. */
function matchDigit(glyph: Glyph, templates: DigitTemplates): number | null {
  const best = new Map<number, number>()
  for (const template of templates) {
    const distance = glyph.reduce((sum, value, index) => sum + (value - (template.glyph[index] ?? 0)) ** 2, 0) / glyph.length
    best.set(template.digit, Math.min(best.get(template.digit) ?? Infinity, distance))
  }
  const [first, second] = [...best].sort((a, b) => a[1] - b[1])
  if (!first || first[1] > 0.03) return null
  return second && second[1] < first[1] * 1.5 ? null : first[0]
}

function readCounts(panel: Panel, templates: DigitTemplates): BoardCounts | null {
  const read = (area: keyof BoardCounts): number | null => {
    const digits = glyphs(panel, area).map((glyph) => matchDigit(glyph, templates))
    if (digits.length === 0 || digits.length > 2 || digits.includes(null)) return null
    return Number(digits.join(''))
  }
  const [total, banker, player, tie] = [read('total'), read('banker'), read('player'), read('tie')]
  if (total === null || banker === null || player === null || tie === null) return null
  // 합계가 맞지 않으면 숫자 하나를 잘못 읽은 것이다.
  return total === banker + player + tie ? { total, banker, player, tie } : null
}

export const readPanel = (panel: Panel, templates: DigitTemplates): PanelReading => ({
  at: panel.at,
  big: readBig(panel),
  bead: readBead(panel),
  derived: Object.fromEntries(DERIVED.map((name) => [name, readDerived(panel, name)])) as PanelReading['derived'],
  ask: readAsk(panel),
  counts: readCounts(panel, templates),
})
