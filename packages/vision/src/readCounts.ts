import { hsvAt, toBox } from './panel.ts'
import type { BoardCounts, DigitTemplate, FrameImage, ScreenProfile } from './types.ts'

/** 숫자 하나를 이 크기로 맞춰 비교한다. 높이를 맞추고 너비는 같은 비율로 줄인다. */
export const GLYPH = { width: 10, height: 14 }
const MIN_LIKENESS = 0.8
const MIN_LEAD = 0.04
const COUNT_AREAS = ['total', 'banker', 'player', 'tie'] as const satisfies ReadonlyArray<keyof BoardCounts>

/** 흰 글자의 밝기. 색이 있는 동그라미는 가장 어두운 색 성분이 작아 빠진다. */
const lightAt = (panel: FrameImage, x: number, y: number) => {
  const { s, v } = hsvAt(panel, x, y)
  return v * (1 - s)
}

/** 밝은 세로줄이 이어진 구간을 숫자 하나로 보고 GLYPH 크기의 밝기(0~1)로 바꾼다. */
export function readGlyphs(panel: FrameImage, profile: ScreenProfile, area: keyof BoardCounts): number[][] {
  const part = profile.parts.counts
  if (!part) return []
  const box = toBox(part, profile.panelSize)
  const [left, right] = profile.countAreas[area]
  const from = Math.round(box.x + left * box.width)
  const to = Math.min(panel.width - 1, Math.round(box.x + right * box.width))
  const top = Math.round(box.y)
  const bottom = Math.min(panel.height - 1, Math.round(box.y + box.height))

  let peak = 0
  for (let y = top; y <= bottom; y += 1) for (let x = from; x <= to; x += 1) peak = Math.max(peak, lightAt(panel, x, y))
  if (peak < 0.35) return []

  const found: Array<{ x0: number; x1: number; y0: number; y1: number }> = []
  let open: (typeof found)[number] | null = null
  for (let x = from; x <= to; x += 1) {
    let first = -1
    let last = -1
    for (let y = top; y <= bottom; y += 1) {
      if (lightAt(panel, x, y) <= peak * 0.35) continue
      if (first < 0) first = y
      last = y
    }
    if (first < 0) {
      open = null
      continue
    }
    if (!open) found.push((open = { x0: x, x1: x, y0: first, y1: last }))
    open.x1 = x
    open.y0 = Math.min(open.y0, first)
    open.y1 = Math.max(open.y1, last)
  }

  return found
    .filter((shape) => shape.y1 - shape.y0 >= box.height * 0.4)
    .map((shape) => {
      const light = (x: number, y: number) =>
        x < shape.x0 - 1 || x > shape.x1 + 1 || y < top - 1 || y > bottom + 1 ? 0 : lightAt(panel, x, y) / peak
      const across = (y: number) => Math.max(...Array.from({ length: shape.x1 - shape.x0 + 1 }, (_, index) => light(shape.x0 + index, y)))
      const down = (x: number) => Math.max(...Array.from({ length: shape.y1 - shape.y0 + 1 }, (_, index) => light(x, shape.y0 + index)))
      const upper = edge(across, shape.y0 - 1, 1)
      const lower = edge(across, shape.y1 + 1, -1)
      const start = edge(down, shape.x0 - 1, 1)
      const scale = (lower - upper) / (GLYPH.height - 1)
      return Array.from({ length: GLYPH.width * GLYPH.height }, (_, index) => {
        const x = start + (index % GLYPH.width) * scale
        const y = upper + Math.floor(index / GLYPH.width) * scale
        const x0 = Math.floor(x)
        const y0 = Math.floor(y)
        const mixed = (row: number) => light(x0, row) * (1 - (x - x0)) + light(x0 + 1, row) * (x - x0)
        return mixed(y0) * (1 - (y - y0)) + mixed(y0 + 1) * (y - y0)
      })
    })
}

/**
 * 밝기가 가장 밝은 곳의 절반이 되는 지점. 화소 단위로 자르면 흐린 가장자리 한 줄에 따라
 * 숫자의 비율이 달라져서 소수점까지 구한다.
 */
function edge(profile: (at: number) => number, from: number, direction: 1 | -1): number {
  let at = from
  for (let step = 0; step < 6 && profile(at + direction) < 0.5; step += 1) at += direction
  const before = profile(at)
  const after = profile(at + direction)
  return after <= before ? at : at + direction * Math.min(1, Math.max(0, (0.5 - before) / (after - before)))
}

/** 두 그림의 닮은 정도(-1~1). 밝기와 굵기가 조금 달라도 모양이 같으면 1에 가깝다. */
function likeness(glyph: readonly number[], template: readonly number[], shiftX: number, shiftY: number): number {
  const size = glyph.length
  let sumA = 0
  let sumB = 0
  let sumAA = 0
  let sumBB = 0
  let sumAB = 0
  for (let index = 0; index < size; index += 1) {
    const x = (index % GLYPH.width) + shiftX
    const y = Math.floor(index / GLYPH.width) + shiftY
    const a = glyph[index] ?? 0
    const b = x < 0 || y < 0 || x >= GLYPH.width || y >= GLYPH.height ? 0 : (template[y * GLYPH.width + x] ?? 0)
    sumA += a
    sumB += b
    sumAA += a * a
    sumBB += b * b
    sumAB += a * b
  }
  const variance = (sumAA - (sumA * sumA) / size) * (sumBB - (sumB * sumB) / size)
  return variance <= 0 ? 0 : (sumAB - (sumA * sumB) / size) / Math.sqrt(variance)
}

/** 가장 닮은 숫자를 고른다. 닮은 정도가 낮거나 둘째 후보와 가까우면 읽지 못한 것으로 본다. */
export function matchDigit(glyph: readonly number[], templates: readonly DigitTemplate[]): number | null {
  const best = new Map<number, number>()
  for (const { digit, glyph: code } of templates) {
    const template = [...code].map((level) => Number(level) / 9)
    // 숫자의 가장자리는 화면 크기에 따라 한 화소쯤 다르게 잡힌다.
    for (let shift = 0; shift < 9; shift += 1) {
      best.set(digit, Math.max(best.get(digit) ?? -1, likeness(glyph, template, (shift % 3) - 1, Math.floor(shift / 3) - 1)))
    }
  }
  const [first, second] = [...best].sort((a, b) => b[1] - a[1])
  if (!first || !(first[1] >= MIN_LIKENESS)) return null
  return second && !(first[1] - second[1] >= MIN_LEAD) ? null : first[0]
}

/** 하나라도 못 읽거나 합계가 맞지 않으면 null이다. 틀린 집계로 검산하는 것보다 검산하지 않는 편이 안전하다. */
export function readCounts(panel: FrameImage, profile: ScreenProfile): BoardCounts | null {
  const counts: Partial<BoardCounts> = {}
  for (const area of COUNT_AREAS) {
    const digits = readGlyphs(panel, profile, area).map((glyph) => matchDigit(glyph, profile.digits))
    if (digits.length === 0 || digits.length > 3 || digits.includes(null)) return null
    counts[area] = Number(digits.join(''))
  }
  const { total = 0, banker = 0, player = 0, tie = 0 } = counts
  return total === banker + player + tie ? { total, banker, player, tie } : null
}
