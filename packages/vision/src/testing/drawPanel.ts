// 시험 전용. 판 순서로 로드 판 그림을 만든다. 판독 코드를 쓰지 않으며 index.ts에서 내보내지 않는다.
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import type { RoadColor, RoadInput, Winner } from '@scoreboard/core'
import type { FrameImage, PanelPart, ScreenProfile } from '../types.ts'

type Rgb = readonly [number, number, number]
const RED: Rgb = [208, 24, 40]
const BLUE: Rgb = [58, 124, 214]
const GREEN: Rgb = [20, 150, 80]
const WHITE: Rgb = [255, 255, 255]
const BACKGROUND: Rgb = [13, 10, 10]
const GLYPH_WIDTH = 10

export interface DrawOptions {
  /** 로드 판을 몇 배로 그릴지 */
  scale?: number
  /** 0~1. 화면 전체를 어둡게 한다 */
  brightness?: number
  /** 밀려서 사라진 대로의 왼쪽 열 수 */
  scrolled?: number
  /** 기준 크기의 좌표로 덮을 상자 */
  cover?: { x: number; y: number; width: number; height: number; color: Rgb }
  hideCounts?: boolean
}

export const roundsOf = (code: string): RoadInput[] => {
  const winners: Record<string, Winner> = { B: 'banker', P: 'player', T: 'tie' }
  return [...code.matchAll(/([BPT])([bp]*)/g)].map(([, winner = '', pairs = ''], index) => ({
    id: String(index),
    winner: winners[winner] ?? 'tie',
    playerPair: pairs.includes('p'),
    bankerPair: pairs.includes('b'),
  }))
}

export function drawPanel(rounds: readonly RoadInput[], profile: ScreenProfile, options: DrawOptions = {}): FrameImage {
  const { scale = 1, brightness = 1, scrolled = 0, cover, hideCounts = false } = options
  const width = Math.round(profile.panelSize.width * scale)
  const height = Math.round(profile.panelSize.height * scale)
  const data = new Uint8ClampedArray(width * height * 4)
  /** share는 그 화소가 모양에 덮인 비율. 실제 화면처럼 가장자리가 부드럽게 섞인다. */
  const paint = (x: number, y: number, color: Rgb, share = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const at = (y * width + x) * 4
    color.forEach((level, channel) => {
      data[at + channel] = level * brightness * share + (data[at + channel] ?? 0) * (1 - share)
    })
    data[at + 3] = 255
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) paint(x, y, BACKGROUND)

  /** 기준 크기의 좌표로 모양을 그린다. inside는 가운데에서의 거리로 정한다. */
  const shape = (cx: number, cy: number, reach: number, color: Rgb, inside: (dx: number, dy: number) => boolean) => {
    for (let y = Math.floor((cy - reach) * scale); y <= Math.ceil((cy + reach) * scale); y += 1) {
      for (let x = Math.floor((cx - reach) * scale); x <= Math.ceil((cx + reach) * scale); x += 1) {
        let covered = 0
        for (let sub = 0; sub < 16; sub += 1) {
          if (inside((x + ((sub % 4) + 0.5) / 4) / scale - cx, (y + (Math.floor(sub / 4) + 0.5) / 4) / scale - cy)) covered += 1
        }
        if (covered > 0) paint(x, y, color, covered / 16)
      }
    }
  }
  const ring = (cx: number, cy: number, radius: number, line: number, color: Rgb) =>
    shape(cx, cy, radius + 1, color, (dx, dy) => Math.abs(Math.hypot(dx, dy) - (radius - line / 2)) <= line / 2)
  const disk = (cx: number, cy: number, radius: number, color: Rgb) => shape(cx, cy, radius + 1, color, (dx, dy) => Math.hypot(dx, dy) <= radius)
  const slash = (cx: number, cy: number, radius: number, line: number, color: Rgb) =>
    shape(cx, cy, radius + 1, color, (dx, dy) => Math.abs(dx + dy) <= line && Math.abs(dx) <= radius && Math.abs(dy) <= radius)

  const box = (name: PanelPart) => {
    const part = profile.parts[name]
    if (!part) return null
    const { panelSize: size } = profile
    return { x: part.x * size.width, y: part.y * size.height, width: part.width * size.width, height: part.height * size.height }
  }
  const roads = buildRoads(rounds)
  const main = box('main')
  if (main) {
    const step = main.height / 6
    for (const cell of roads.bigRoad) {
      const cx = main.x + (cell.col - scrolled + 0.5) * step
      const cy = main.y + (cell.row + 0.5) * step
      if (cell.col < scrolled || cell.col - scrolled >= profile.columns) continue
      if (cell.value !== 'tie') ring(cx, cy, step * 0.41, step * 0.13, cell.value === 'banker' ? RED : BLUE)
      if (cell.tieCount > 0) slash(cx, cy, step * 0.4, step * 0.1, GREEN)
      const dot = (position: 'top-left' | 'bottom-right', color: Rgb) => {
        const side = position === 'top-left' ? -1 : 1
        // 샘플 영상에서 잰 점의 가운데와 크기. 점 둘레의 어두운 테두리가 고리를 끊는다.
        const [x, y] = [cx + side * step * 0.34, cy + side * step * 0.26]
        disk(x, y, step * 0.18, BACKGROUND)
        disk(x, y, step * 0.1, color)
      }
      if (profile.pairMarks && cell.playerPair) dot(profile.pairMarks.player, BLUE)
      if (profile.pairMarks && cell.bankerPair) dot(profile.pairMarks.banker, RED)
    }
  }
  const colorOf = (color: RoadColor) => (color === 'red' ? RED : BLUE)
  for (const name of ['eye', 'small', 'cockroach'] as const) {
    const area = box(name)
    if (!area) continue
    const step = area.height / 6
    const overflow = Math.max(0, ...roads[name].map((cell) => cell.col + 1 - profile.derivedColumns))
    for (const cell of roads[name]) {
      if (cell.col < overflow) continue
      const cx = area.x + (cell.col - overflow + 0.5) * step
      const cy = area.y + (cell.row + 0.5) * step
      if (name === 'eye') ring(cx, cy, step * 0.42, step * 0.16, colorOf(cell.value))
      else if (name === 'small') disk(cx, cy, step * 0.4, colorOf(cell.value))
      else slash(cx, cy, step * 0.4, step * 0.14, colorOf(cell.value))
    }
  }

  const counts = box('counts')
  if (counts && !hideCounts) {
    const count = (winner: Winner) => rounds.filter((round) => round.winner === winner).length
    const values = { total: rounds.length, player: count('player'), banker: count('banker'), tie: count('tie') }
    for (const area of ['total', 'player', 'banker', 'tie'] as const) {
      let left = counts.x + profile.countAreas[area][0] * counts.width + 2
      for (const digit of String(values[area])) {
        const glyph = profile.digits.find((template) => template.digit === Number(digit))?.glyph
        if (!glyph) throw new Error(`숫자 ${digit}의 견본이 없습니다.`)
        const rows = glyph.length / GLYPH_WIDTH
        const size = 14 / rows
        const level = (x: number, y: number) => (x < 0 || y < 0 || x >= GLYPH_WIDTH || y >= rows ? 0 : Number(glyph[y * GLYPH_WIDTH + x]) / 9)
        let used = 0
        for (let y = -1; y < Math.round(15 * scale); y += 1) {
          for (let x = -1; x < Math.round((GLYPH_WIDTH + 1) * size * scale); x += 1) {
            const gx = (x + 0.5) / scale / size - 0.5
            const gy = (y + 0.5) / scale / size - 0.5
            const [x0, y0] = [Math.floor(gx), Math.floor(gy)]
            const row = (at: number) => level(x0, at) * (1 - (gx - x0)) + level(x0 + 1, at) * (gx - x0)
            const light = row(y0) * (1 - (gy - y0)) + row(y0 + 1) * (gy - y0)
            if (light < 0.05) continue
            used = Math.max(used, gx + 1)
            paint(Math.round(left * scale) + x, Math.round((counts.y + 3) * scale) + y, WHITE, light)
          }
        }
        left += used * size + 2
      }
    }
  }

  if (!hideCounts) {
    // 글자가 있는 동그라미. 글자 때문에 가운데가 비어도 바깥 모양으로 찾을 수 있어야 한다.
    for (const { color, x, y, diameter } of profile.anchors) {
      const [cx, cy, radius] = [x * profile.panelSize.width, y * profile.panelSize.height, (diameter * profile.panelSize.width) / 2]
      disk(cx, cy, radius, color === 'banker' ? RED : color === 'player' ? BLUE : GREEN)
      shape(cx, cy, radius, WHITE, (dx, dy) => (Math.abs(dx + 3) <= 1.2 && Math.abs(dy) <= 6) || (Math.abs(dy + 5) <= 1.2 && dx >= -4 && dx <= 4))
    }
  }

  const askArea = box('askRoad')
  if (askArea && profile.askMarks) {
    const ask = buildAskRoad(rounds)
    for (const winner of ['banker', 'player'] as const) {
      for (const name of ['eye', 'small', 'cockroach'] as const) {
        const color = ask[winner][name]
        if (!color) continue
        const cx = askArea.x + profile.askMarks[winner][name] * askArea.width
        const cy = askArea.y + askArea.height / 2
        const vivid: Rgb = color === 'red' ? [240, 20, 20] : [30, 120, 255]
        if (name === 'eye') ring(cx, cy, 8.5, 2.5, vivid)
        else if (name === 'small') disk(cx, cy, 8.5, vivid)
        else slash(cx, cy, 8, 2, vivid)
      }
    }
  }

  if (cover) {
    for (let y = Math.round(cover.y * scale); y < (cover.y + cover.height) * scale; y += 1) {
      for (let x = Math.round(cover.x * scale); x < (cover.x + cover.width) * scale; x += 1) paint(x, y, cover.color)
    }
  }
  return { width, height, data }
}

/** 더 큰 화면의 한 곳에 로드 판을 넣는다. 화면 공유에서 창 전체가 넘어오는 상황이다. */
export function placeInScreen(panel: FrameImage, size: { width: number; height: number }, at: { x: number; y: number }) {
  const data = new Uint8ClampedArray(size.width * size.height * 4).fill(90)
  for (let y = 0; y < panel.height; y += 1) {
    data.set(panel.data.subarray(y * panel.width * 4, (y + 1) * panel.width * 4), ((at.y + y) * size.width + at.x) * 4)
  }
  const frame: FrameImage = { ...size, data }
  return {
    frame,
    region: { x: at.x / size.width, y: at.y / size.height, width: panel.width / size.width, height: panel.height / size.height },
  }
}

/** 화면 공유의 영상(I420)처럼 밝기는 화소마다, 색은 2×2 화소마다 하나만 남긴다. 작은 표시의 색이 옆 화소로 번진다. */
export function smearColor({ width, height, data }: FrameImage): FrameImage {
  const out = new Uint8ClampedArray(data.length).fill(255)
  const colorAt = (at: number) => [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0] as const
  for (let top = 0; top < height; top += 2) {
    for (let left = 0; left < width; left += 2) {
      const block: Array<{ at: number; light: number }> = []
      let [red, blue] = [0, 0]
      for (let y = top; y < Math.min(top + 2, height); y += 1) {
        for (let x = left; x < Math.min(left + 2, width); x += 1) {
          const at = (y * width + x) * 4
          const [r, g, b] = colorAt(at)
          const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
          block.push({ at, light })
          red += r - light
          blue += b - light
        }
      }
      for (const { at, light } of block) {
        const [r, b] = [light + red / block.length, light + blue / block.length]
        out[at] = r
        out[at + 1] = (light - 0.2126 * r - 0.0722 * b) / 0.7152
        out[at + 2] = b
      }
    }
  }
  return { width, height, data: out }
}
