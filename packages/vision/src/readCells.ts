import type { MainWinner } from '@scoreboard/core'
import { eachPixel, hsvAt, toBox } from './panel.ts'
import type { Hsv } from './panel.ts'
import type { BoardCell, BoardSnapshot, ColorRange, FrameImage, PairPosition, ScreenProfile } from './types.ts'

export const ROWS = 6

/** 칸 너비에 대한 비율. 옆 칸의 고리가 섞이지 않게 칸보다 조금 작게 본다. */
const LOOK = 0.83
/** 칸 화소 중 이만큼이 그 색이면 표시가 있다. 샘플 영상에서 빈칸은 0, 표시가 있는 칸은 0.46 이상이 대부분이다. */
const MARK_SHARE = 0.1
const SURE_SHARE = 0.3
const TIE_SHARE = 0.06
/** 바탕이 이보다 적게 보이면 가려진 칸이다. */
const EMPTY_SHARE = { none: 0.5, sure: 0.9 }
/** 화면에서 가장 밝은 흰 글자의 밝기. 어두워진 화면은 이 값이 낮다. */
const SURE_BRIGHTNESS = 0.8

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
 * 고리 바깥 모서리의 점. 고리와 색이 같으면 고리 조각과 헷갈리므로 네 모서리를 서로 빼서
 * 고리가 칸 가운데에서 어긋난 만큼을 없앤다. 값은 칸 너비 13화소에서 잰 점의 밝기 합이다.
 */
function hasDot(panel: FrameImage, cx: number, cy: number, step: number, position: PairPosition, color: ColorRange, ring: ColorRange): boolean {
  const side = position === 'top-left' ? -1 : 1
  const unit = step / 13.27
  const corner = (sideX: number, sideY: number, inner: number) => {
    let sum = 0
    for (let y = Math.floor(cy - step / 2); y <= cy + step / 2; y += 1) {
      for (let x = Math.floor(cx - step / 2); x <= cx + step / 2; x += 1) {
        const outX = (x - cx) * sideX
        const outY = (y - cy) * sideY
        if (Math.min(outX, outY) < inner * unit || Math.max(outX, outY) > 6.4 * unit) continue
        const pixel = hsvAt(panel, x, y)
        if (matches(pixel, color)) sum += pixel.v
      }
    }
    return sum / unit ** 2
  }
  // 고리와 색이 다르면 헷갈릴 것이 없어 고리 위까지 넓게 본다.
  if (color !== ring) return corner(side, side, 2.2) >= 2
  // 반대쪽 모서리에 다른 것이 비쳐 합이 커질 수 있으므로 점이 있을 모서리 자체도 진해야 한다.
  const own = corner(side, side, 3.6)
  return own >= 2.1 && own + corner(-side, -side, 3.6) - corner(side, -side, 3.6) - corner(-side, side, 3.6) >= 1.5
}

export function readCells(panel: FrameImage, profile: ScreenProfile): CellReading {
  const { palette, pairMarks, columns } = profile
  const part = profile.parts.main
  if (!part) return { cells: [], covered: [], minConfidence: 0 }
  const area = toBox(part, profile.panelSize)
  const step = area.height / ROWS
  const cells: BoardCell[] = []
  const empties: BoardSnapshot['covered'] = []

  for (let col = 0; col < columns; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const cx = area.x + (col + 0.5) * step
      const cy = area.y + (row + 0.5) * step
      const size = step * LOOK
      const seen = { banker: 0, player: 0, tie: 0, empty: 0, all: 0 }
      eachPixel(panel, { x: cx - size / 2, y: cy - size / 2, width: size, height: size }, (color) => {
        seen.all += 1
        if (matches(color, palette.banker)) seen.banker += 1
        else if (matches(color, palette.player)) seen.player += 1
        else if (matches(color, palette.tie)) seen.tie += 1
        else if (Math.abs(color.v - palette.empty.v) <= palette.empty.tolerance) seen.empty += 1
      })
      const winner: MainWinner = seen.banker > seen.player ? 'banker' : 'player'
      const own = seen[winner] / seen.all
      const other = seen[winner === 'banker' ? 'player' : 'banker'] / seen.all
      const known = (seen.banker + seen.player + seen.tie + seen.empty) / seen.all

      // 첫 결과 전의 타이는 고리 없이 첫 칸에 표시와 페어 점만 나온다. 점은 색이 번져도 고리보다 훨씬 작다.
      const isLoneTie = col === 0 && row === 0 && own < SURE_SHARE && seen.tie / seen.all >= TIE_SHARE && seen.empty > seen.tie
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
      const dot = (who: MainWinner) =>
        pairMarks !== null && hasDot(panel, cx, cy, step, pairMarks[who], palette[who], palette[winner])
      cells.push({
        col,
        row,
        winner,
        tieMark: seen.tie / seen.all >= TIE_SHARE,
        playerPair: dot('player'),
        bankerPair: dot('banker'),
        confidence,
      })
    }
  }
  const light = clamp(brightnessOf(panel, profile) / SURE_BRIGHTNESS)
  const dimmed = <T extends { confidence: number }>(list: readonly T[]) => list.map((cell) => ({ ...cell, confidence: cell.confidence * light }))
  const read = { cells: dimmed(cells), covered: dimmed(empties).filter(({ confidence }) => confidence < 1) }
  return { ...read, minConfidence: lowestConfidence(read) }
}
