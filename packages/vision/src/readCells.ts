import type { MainWinner } from '@scoreboard/core'
import { eachPixel, toBox } from './panel.ts'
import type { Hsv } from './panel.ts'
import type { BoardCell, BoardSnapshot, ColorRange, FrameImage, PairPosition, ScreenProfile } from './types.ts'

export const ROWS = 6

/** 칸 너비에 대한 비율. 옆 칸의 고리가 섞이지 않게 칸보다 조금 작게 본다. */
const LOOK = 0.83
/** 칸 화소 중 이만큼이 그 색이면 표시가 있다. 샘플 영상에서 빈칸은 0, 표시가 있는 칸은 0.46 이상이 대부분이다. */
const MARK_SHARE = 0.1
const SURE_SHARE = 0.3
const TIE_SHARE = 0.06
/** 표시가 있는 칸에 초록이 이만큼 보이면 작은 화면에서 흐려진 타이일 수 있다. */
const FAINT_TIE_SHARE = 0.015
/** 고리 색이 이보다 적으면 고리가 아니라 페어 점이다. 공유한 화면에서 점은 0.15까지, 타이에 덮인 고리는 0.21부터였다. */
const LONE_TIE_RING = 0.18
/**
 * 페어 점을 볼 자리(고리 가운데에서 가로·세로로 떨어진 거리)와 반지름은 칸 너비에 대한 비율이다. 고리가 조금 걸치는 자리라
 * 고리와 색이 같으면 더 밝아야 점으로 본다. 샘플 영상에서 같은 색은 점이 있으면 0.22, 없으면 0.11까지였고 다른 색은 0.097과 0.017이었다.
 */
const DOT = { reach: 0.37, radius: 0.12, same: 0.17, other: 0.06 }
/** 바탕이 이보다 적게 보이면 가려진 칸이다. */
const EMPTY_SHARE = { none: 0.5, sure: 0.9 }
/** 화면에서 가장 밝은 흰 글자의 밝기. 어두워진 화면은 이 값이 낮다. */
const SURE_BRIGHTNESS = 0.8

interface Point {
  x: number
  y: number
}

export type CellReading = Pick<BoardSnapshot, 'cells' | 'covered' | 'minConfidence'>

export const matches = (color: Hsv, range: ColorRange): boolean =>
  color.s >= range.s && color.v >= range.v && Math.abs(((color.h - range.h + 540) % 360) - 180) <= range.tolerance

const clamp = (value: number) => Math.min(1, Math.max(0, value))

export const lowestConfidence = ({ cells, covered }: Pick<BoardSnapshot, 'cells' | 'covered'>): number =>
  Math.min(1, ...[...cells, ...covered].map(({ confidence }) => confidence))

/** 가장 밝은 흰 글자의 밝기. 집계는 항상 보이므로 화면이 어두워졌는지 재는 기준으로 쓴다. */
export function brightnessOf(panel: FrameImage, profile: ScreenProfile): number {
  const area = profile.parts.counts
  if (!area) return 1
  let peak = 0
  eachPixel(panel, toBox(area, profile.panelSize), (color) => {
    if (color.s < 0.3) peak = Math.max(peak, color.v)
  })
  return peak
}

/**
 * 고리 바깥 모서리의 페어 점. 점이 있을 자리를 둥글게 보고 밝기의 평균을 잰다.
 * 고리와 색이 다른 점은 작은 화면에서 고리 색과 섞여 자주색이 되므로, 고리도 타이도 아닌 색이면 모두 센다.
 */
function hasDot(panel: FrameImage, ring: Point, step: number, position: PairPosition, isSameColor: boolean, ringColor: ColorRange, tie: ColorRange): boolean {
  const reach = step * DOT.reach * (position === 'top-left' ? -1 : 1)
  const radius = step * DOT.radius
  const at = { x: ring.x + reach, y: ring.y + reach }
  let light = 0
  eachPixel(panel, { x: at.x - radius - 1, y: at.y - radius - 1, width: radius * 2 + 2, height: radius * 2 + 2 }, (color, x, y) => {
    const isRing = matches(color, ringColor)
    if (isSameColor ? !isRing : isRing || matches(color, tie) || color.s < 0.35 || color.v < 0.2) return
    light += color.v * clamp(radius + 0.5 - Math.hypot(x + 0.5 - at.x, y + 0.5 - at.y))
  })
  return light / (Math.PI * radius ** 2) >= (isSameColor ? DOT.same : DOT.other)
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

/** 영역이 어긋난 만큼. 고리마다 색 화소의 가운데가 칸 가운데에서 벗어난 정도를 재고 가운데값을 쓴다. */
function offsetOf(panel: FrameImage, cells: readonly BoardCell[], step: number, centerOf: (cell: BoardCell) => Point, colorOf: (cell: BoardCell) => ColorRange): Point {
  let offset: Point = { x: 0, y: 0 }
  // 많이 어긋나면 처음에는 고리의 한쪽이 잘리므로, 옮긴 자리에서 한 번 더 잰다.
  for (let round = 0; round < 2; round += 1) {
    const found = cells.map((cell) => {
      const center = centerOf(cell)
      const [left, top] = [center.x + offset.x, center.y + offset.y]
      let [x, y, all] = [0, 0, 0]
      eachPixel(panel, { x: left - step / 2, y: top - step / 2, width: step, height: step }, (color, atX, atY) => {
        if (!matches(color, colorOf(cell))) return
        x += atX + 0.5 - center.x
        y += atY + 0.5 - center.y
        all += 1
      })
      return { x: x / Math.max(1, all), y: y / Math.max(1, all) }
    })
    offset = { x: median(found.map(({ x }) => x)), y: median(found.map(({ y }) => y)) }
  }
  return offset
}

/** ties는 집계의 타이 수. 보이는 타이 표시가 이보다 적으면 흐린 칸을 확신하지 않는다. */
export function readCells(panel: FrameImage, profile: ScreenProfile, ties = 0): CellReading {
  const { palette, pairMarks, columns } = profile
  const part = profile.parts.main
  if (!part) return { cells: [], covered: [], minConfidence: 0 }
  const area = toBox(part, profile.panelSize)
  const step = area.height / ROWS
  const centerOf = ({ col, row }: { col: number; row: number }): Point => ({ x: area.x + (col + 0.5) * step, y: area.y + (row + 0.5) * step })
  const cells: BoardCell[] = []
  const faint = new Set<BoardCell>()
  const empties: BoardSnapshot['covered'] = []

  for (let col = 0; col < columns; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const center = centerOf({ col, row })
      const size = step * LOOK
      const seen = { banker: 0, player: 0, tie: 0, empty: 0, all: 0 }
      eachPixel(panel, { x: center.x - size / 2, y: center.y - size / 2, width: size, height: size }, (color) => {
        seen.all += 1
        if (matches(color, palette.banker)) seen.banker += 1
        else if (matches(color, palette.player)) seen.player += 1
        else if (matches(color, palette.tie)) seen.tie += 1
        else if (Math.abs(color.v - palette.empty.v) <= palette.empty.tolerance) seen.empty += 1
      })
      const winner: MainWinner = seen.banker > seen.player ? 'banker' : 'player'
      const own = seen[winner] / seen.all
      const other = seen[winner === 'banker' ? 'player' : 'banker'] / seen.all
      const tie = seen.tie / seen.all
      const known = (seen.banker + seen.player + seen.tie + seen.empty) / seen.all

      // 첫 결과 전의 타이는 고리 없이 첫 칸에 표시와 페어 점만 나온다. 점은 색이 번져도 고리보다 훨씬 작다.
      const isLoneTie = col === 0 && row === 0 && own < LONE_TIE_RING && tie >= TIE_SHARE && seen.empty > seen.tie
      if (own < MARK_SHARE || isLoneTie) {
        // 바탕이 아닌 것이 보이는데 표시도 아니면 가려졌거나 그려지는 중이다.
        const clear = isLoneTie ? known : seen.empty / seen.all
        empties.push({ col, row, confidence: clamp((clear - EMPTY_SHARE.none) / (EMPTY_SHARE.sure - EMPTY_SHARE.none)) })
        continue
      }
      // 고리 안쪽은 비어 있다. 칸이 한 색으로 가득 차면 로드의 표시가 아니다.
      const hollow = clamp((1 - own) / 0.1)
      // 반대 색 페어 점은 고리의 3분의 1을 넘지 않는다.
      const purity = clamp((own - other) / own / 0.67)
      const confidence = Math.min(clamp(own / SURE_SHARE), purity, clamp((known - 0.5) / 0.3), hollow)
      const cell: BoardCell = { col, row, winner, tieMark: tie >= TIE_SHARE, playerPair: false, bankerPair: false, confidence }
      cells.push(cell)
      if (!cell.tieMark && tie >= FAINT_TIE_SHARE) faint.add(cell)
    }
  }
  if (cells.filter((cell) => cell.tieMark).length < ties) for (const cell of faint) cell.confidence = Math.min(cell.confidence, 0.5)
  if (pairMarks) {
    const ringOf = (cell: BoardCell) => palette[cell.winner]
    const offset = offsetOf(panel, cells, step, centerOf, ringOf)
    for (const cell of cells) {
      const { x, y } = centerOf(cell)
      const dot = (who: MainWinner) => hasDot(panel, { x: x + offset.x, y: y + offset.y }, step, pairMarks[who], who === cell.winner, ringOf(cell), palette.tie)
      cell.playerPair = dot('player')
      cell.bankerPair = dot('banker')
    }
  }
  const light = clamp(brightnessOf(panel, profile) / SURE_BRIGHTNESS)
  const dimmed = <T extends { confidence: number }>(list: readonly T[]) => list.map((cell) => ({ ...cell, confidence: cell.confidence * light }))
  const read = { cells: dimmed(cells), covered: dimmed(empties).filter(({ confidence }) => confidence < 1) }
  return { ...read, minConfidence: lowestConfidence(read) }
}
