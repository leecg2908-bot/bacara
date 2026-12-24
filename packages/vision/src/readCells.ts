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
/**
 * 작은 화면에서는 고리의 색이 빗금에 번져 초록으로 보이지 않는다. 그래도 빗금이 지나는 고리 안쪽은 초록이 다른 색보다 세다.
 * 0.7배로 줄인 샘플 영상에서 타이가 있는 칸은 0.02 이상, 없는 칸은 -0.09 이하였다. 회색으로 덮인 칸은 0이다.
 */
const SLASH_GREEN = 0.01
/** 빗금에서 초록을 재는 자리. 고리 가운데에서 떨어진 거리(칸 너비 비율)다. */
const SLASH_SPOTS = Array.from({ length: 9 }, (_, index) => 0.05 + index * 0.02)
/** 고리 색이 이보다 적으면 고리가 아니라 페어 점이다. 공유한 화면에서 점은 0.15까지, 타이에 덮인 고리는 0.21부터였다. */
const LONE_TIE_RING = 0.18
/** 샘플 영상의 원본 화소에서 잰 고리와 페어 점의 모양. 칸 너비에 대한 비율이다. 점 둘레의 어두운 테두리(rim까지)가 고리를 끊는다. */
const RING = { radius: 0.345, half: 0.065 }
const DOT = { x: 0.34, y: 0.26, radius: 0.1, rim: 0.18 }
/** 화면 공유에서 흐려지는 정도(칸 너비 비율). */
const BLUR = 0.0525
/** 점 모양과 이만큼 닮으면 페어다. 공유한 샘플 영상에서 점이 있으면 0.65 이상, 없으면 0.24 이하였다. */
const DOT_LIKENESS = 0.35
/** 반투명한 것의 가장자리가 지나는 고리는 한쪽만 어두워 점과 닮아 보인다. 두 옆 사분면 어느 쪽과 비교해도 이만큼은 닮아야 한다. */
const EITHER_LIKENESS = 0.2
/** 고리가 다른 고리에 견줘 이만큼도 보이지 않으면 페어가 있다고 하지 않는다. */
const LEAST_RING = 0.25
/** 바탕이 다른 칸보다 이만큼 밝은 칸(강조)에서는 점을 가려낼 수 없다. */
const MOST_GLOW = 0.15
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

/** 점이 놓이는 사분면에서 밝기를 읽는 자리. 고리 가운데에서 떨어진 거리(칸 너비 비율)다. */
const SPOTS: readonly Point[] = Array.from({ length: 64 }, (_, index) => ({ x: 0.08 + (index % 8) * 0.06, y: 0.08 + Math.floor(index / 8) * 0.06 }))
/** 옆 사분면을 대각선으로 지나는 타이 빗금이 덮지 않는 자리 */
const isOffSlash = SPOTS.map(({ x, y }) => Math.abs(x - y) > 0.2)
const product = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0)

/** 페어 점이 생길 때의 밝기 변화. 점 자리는 밝아지고, 테두리가 지나는 고리는 어두워진다. */
const DOT_SHAPE: readonly number[] = (() => {
  const steps = [-3, -2, -1, 0, 1, 2, 3].map((step) => step / 1.5)
  const blurred = (level: (x: number, y: number) => number) =>
    SPOTS.map(({ x, y }) => {
      let [sum, all] = [0, 0]
      for (const dx of steps) {
        for (const dy of steps) {
          const weight = Math.exp(-(dx ** 2 + dy ** 2) / 2)
          sum += weight * level(x + dx * BLUR, y + dy * BLUR)
          all += weight
        }
      }
      return sum / all
    })
  const ring = (x: number, y: number) => (Math.abs(Math.hypot(x, y) - RING.radius) <= RING.half ? 1 : 0)
  const change = blurred((x, y) => {
    const away = Math.hypot(x - DOT.x, y - DOT.y)
    return away <= DOT.radius ? 1 - ring(x, y) : away <= DOT.rim ? -ring(x, y) : 0
  })
  // 고리마다 화소에 걸친 자리가 조금씩 다르다. 그 차이를 점으로 보지 않도록 고리가 옮겨질 때의 변화를 뺀다. 두 대각선 방향은 서로 겹치지 않는다.
  let shape = change
  for (const [dx, dy] of [[0.01, 0.01], [0.01, -0.01]] as const) {
    const moved = blurred((x, y) => ring(x + dx, y + dy) - ring(x - dx, y - dy))
    const share = product(shape, moved) / product(moved, moved)
    shape = shape.map((value, index) => value - share * (moved[index] ?? 0))
  }
  const size = product(shape, change)
  return shape.map((value) => value / size)
})()

/** 화소 사이의 값. 고리마다 화소에 걸친 자리가 달라, 같은 자리끼리 비교하려면 사이 값이 필요하다. */
function valueAt(panel: FrameImage, x: number, y: number, valueOf: (red: number, green: number, blue: number) => number): number {
  const [left, top] = [Math.floor(x - 0.5), Math.floor(y - 0.5)]
  const [fx, fy] = [x - 0.5 - left, y - 0.5 - top]
  const at = (column: number, row: number) => {
    const index = (Math.min(panel.height - 1, Math.max(0, row)) * panel.width + Math.min(panel.width - 1, Math.max(0, column))) * 4
    return valueOf(panel.data[index] ?? 0, panel.data[index + 1] ?? 0, panel.data[index + 2] ?? 0) / 255
  }
  return (at(left, top) * (1 - fx) + at(left + 1, top) * fx) * (1 - fy) + (at(left, top + 1) * (1 - fx) + at(left + 1, top + 1) * fx) * fy
}
const lightAt = (panel: FrameImage, x: number, y: number) => valueAt(panel, x, y, Math.max)
const greenAt = (panel: FrameImage, x: number, y: number) => valueAt(panel, x, y, (red, green, blue) => green - Math.max(red, blue))

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

interface Fit {
  gain: number
  base: number
}

/** light에 가장 가까운 base + gain × shape */
function fitBrightness(shape: readonly number[], light: readonly number[]): Fit {
  const [middle, level] = [mean(shape), mean(light)]
  const spread = shape.map((value) => value - middle)
  const gain = product(spread, light) / (product(spread, spread) || 1)
  return { gain, base: level - gain * middle }
}

/**
 * 영역이 어긋난 만큼. 고리의 색 화소가 고리 반지름에서 벗어난 방향을 모아 고리의 가운데를 찾고, 고리들의 가운데값을 쓴다.
 * 페어 점은 고리를 끊거나 불룩하게 해서 고리가 한두 개뿐인 슈 초반에 가운데를 크게 옮긴다. 그래서 점이 놓이는 두 자리는 보지 않는다.
 */
function offsetOf(panel: FrameImage, cells: readonly BoardCell[], step: number, centerOf: (cell: BoardCell) => Point, colorOf: (cell: BoardCell) => ColorRange): Point {
  let offset: Point = { x: 0, y: 0 }
  // 많이 어긋나면 처음에는 고리의 한쪽이 잘리고 점의 자리도 틀리므로, 옮긴 자리에서 되풀이해 잰다.
  for (let round = 0; round < 4; round += 1) {
    const found = cells.map((cell) => {
      const [left, top] = [centerOf(cell).x + offset.x, centerOf(cell).y + offset.y]
      let [xx, xy, yy, outX, outY] = [0, 0, 0, 0, 0]
      eachPixel(panel, { x: left - step / 2, y: top - step / 2, width: step, height: step }, (color, atX, atY) => {
        if (!matches(color, colorOf(cell))) return
        const [x, y] = [(atX + 0.5 - left) / step, (atY + 0.5 - top) / step]
        const far = Math.hypot(x, y)
        const isDotPlace = round > 0 && x * y > 0 && Math.hypot(Math.abs(x) - DOT.x, Math.abs(y) - DOT.y) < DOT.rim
        // 0.5보다 먼 화소는 이웃 칸의 고리다.
        if (far < 0.1 || far > 0.5 || isDotPlace) return
        const out = (far - RING.radius) / far
        xx += (x / far) ** 2
        xy += (x * y) / far ** 2
        yy += (y / far) ** 2
        outX += out * x
        outY += out * y
      })
      // 두 방향의 치우침을 함께 푼다. 고리가 거의 보이지 않으면 옮기지 않는다.
      const size = xx * yy - xy ** 2
      if (size < 0.01) return offset
      return { x: offset.x + (step * (yy * outX - xy * outY)) / size, y: offset.y + (step * (xx * outY - xy * outX)) / size }
    })
    offset = { x: median(found.map(({ x }) => x)), y: median(found.map(({ y }) => y)) }
  }
  return offset
}

/**
 * 고리 바깥 모서리의 페어 점. 점이 놓이는 사분면을 점이 놓이지 않는 옆 사분면과 비교해, 달라진 모양이 점과 닮았는지 본다.
 * 비교할 모습은 같은 색 고리들의 옆 사분면을 평균 낸다. 타이 표시가 옆 사분면을 덮은 고리는 뺀다.
 * 서서히 나타나거나 반투명한 것에 덮인 고리는 어두워진 것만으로 점과 닮아 보이므로, 그 칸의 옆 사분면에 밝기를 맞춰 비교한다.
 * 없는 페어를 적는 것보다 비워 두는 편이 나으므로, 가려낼 수 없으면 페어가 없다고 한다.
 */
function readPairs(panel: FrameImage, cells: readonly BoardCell[], step: number, centerOf: (cell: BoardCell) => Point, { pairMarks, palette }: ScreenProfile): void {
  if (!pairMarks) return
  const offset = offsetOf(panel, cells, step, centerOf, (cell) => palette[cell.winner])
  const quadrant = (cell: BoardCell, sideX: number, sideY: number) => {
    const { x, y } = centerOf(cell)
    return SPOTS.map((spot) => lightAt(panel, x + offset.x + sideX * spot.x * step, y + offset.y + sideY * spot.y * step))
  }
  const average = (list: ReadonlyArray<readonly number[]>) => SPOTS.map((_, index) => mean(list.map((lights) => lights[index] ?? 0)))
  const seen = cells.map((cell) => ({ cell, sides: [quadrant(cell, 1, -1), quadrant(cell, -1, 1)] }))
  const bare = seen.filter(({ cell }) => !cell.tieMark)
  const plainOf = (winner: MainWinner) => {
    const rings = [bare.filter(({ cell }) => cell.winner === winner), bare, seen].find((list) => list.length > 0) ?? []
    return average(rings.flatMap(({ sides }) => sides))
  }
  const [banker, player] = [plainOf('banker'), plainOf('player')]
  for (const { cell, sides } of seen) {
    const ring = cell.winner === 'banker' ? banker : player
    const clear = (lights: readonly number[]) => (cell.tieMark ? lights.filter((_, index) => isOffSlash[index]) : lights)
    const [both, ...either] = [average(sides), ...sides].map((side) => fitBrightness(clear(ring), clear(side))) as [Fit, Fit, Fit]
    const hasDot = (position: PairPosition) => {
      const sign = position === 'top-left' ? -1 : 1
      const lights = quadrant(cell, sign, sign)
      const isLike = ({ gain, base }: Fit, least: number) =>
        gain >= LEAST_RING && product(lights.map((light, index) => light - base - gain * (ring[index] ?? 0)), DOT_SHAPE) >= least * gain * Math.max(...ring)
      return both.base <= MOST_GLOW && isLike(both, DOT_LIKENESS) && either.every((fit) => isLike(fit, EITHER_LIKENESS))
    }
    cell.playerPair = hasDot(pairMarks.player)
    cell.bankerPair = hasDot(pairMarks.banker)
  }
}

/** 고리 안쪽을 지나는 빗금이 얼마나 초록인지. 가운데에서 오른쪽 위와 왼쪽 아래 가운데 약한 쪽을 쓴다. */
const slashGreen = (panel: FrameImage, { x, y }: Point, step: number) =>
  Math.min(...[1, -1].map((side) => mean(SLASH_SPOTS.map((away) => greenAt(panel, x + side * away * step, y - side * away * step)))))

/** ties는 집계의 타이 수. 보이는 타이 표시가 이보다 적으면 흐린 칸을 확신하지 않는다. */
export function readCells(panel: FrameImage, profile: ScreenProfile, ties = 0): CellReading {
  const { palette, columns } = profile
  const part = profile.parts.main
  if (!part) return { cells: [], covered: [], minConfidence: 0 }
  const area = toBox(part, profile.panelSize)
  const step = area.height / ROWS
  const centerOf = ({ col, row }: { col: number; row: number }): Point => ({ x: area.x + (col + 0.5) * step, y: area.y + (row + 0.5) * step })
  const brightness = brightnessOf(panel, profile)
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
      const tieMark = tie >= TIE_SHARE || slashGreen(panel, center, step) > SLASH_GREEN * brightness
      const cell: BoardCell = { col, row, winner, tieMark, playerPair: false, bankerPair: false, confidence }
      cells.push(cell)
      if (!cell.tieMark && tie >= FAINT_TIE_SHARE) faint.add(cell)
    }
  }
  if (cells.filter((cell) => cell.tieMark).length < ties) for (const cell of faint) cell.confidence = Math.min(cell.confidence, 0.5)
  readPairs(panel, cells, step, centerOf, profile)
  const light = clamp(brightness / SURE_BRIGHTNESS)
  const dimmed = <T extends { confidence: number }>(list: readonly T[]) => list.map((cell) => ({ ...cell, confidence: cell.confidence * light }))
  const read = { cells: dimmed(cells), covered: dimmed(empties).filter(({ confidence }) => confidence < 1) }
  return { ...read, minConfidence: lowestConfidence(read) }
}
