import { describe, expect, test } from 'vitest'
import { firstCandidates } from './crossCheck.ts'
import { locatePanel } from './locatePanel.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readBoard } from './readBoard.ts'
import { drawPanel, placeInScreen, roundsOf, smearColor } from './testing/drawPanel.ts'
import type { FrameImage, Region } from './types.ts'

const CODE = 'BPPPBPPPPPBPPBBTPBPB'
const SCREEN = { width: 1500, height: 900 }

/** 찾은 영역의 네 변이 실제와 몇 화소 다른지 */
const errors = (found: Region | null, actual: Region, frame: FrameImage) => {
  if (!found) return [Infinity]
  const edges = ({ x, y, width, height }: Region) => [x * frame.width, y * frame.height, (x + width) * frame.width, (y + height) * frame.height]
  const expected = edges(actual)
  return edges(found).map((edge, index) => Math.abs(edge - (expected[index] ?? 0)))
}

/** 여섯 줄 구슬판. 우리 기록판처럼 칸을 거의 채운 동그라미를 위에서 아래로 놓는다. */
const withBeads = (frame: FrameImage, at: { x: number; y: number }, pitch: number, radius: number, code: string): FrameImage => {
  const data = frame.data.slice()
  const colors: Record<string, readonly number[]> = { B: [201, 52, 58], P: [36, 104, 196], T: [15, 122, 88] }
  ;[...code].forEach((name, index) => {
    const [cx, cy] = [at.x + (Math.floor(index / 6) + 0.5) * pitch, at.y + ((index % 6) + 0.5) * pitch]
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) data.set(colors[name] ?? [], (y * frame.width + x) * 4)
      }
    }
  })
  return { ...frame, data }
}

describe('로드 판 찾기', () => {
  test.each([0.7, 1, 1.35, 2])('화면 어디에 있어도 찾아 바로 읽을 수 있다: %s배', (scale) => {
    const { frame, region } = placeInScreen(drawPanel(roundsOf(CODE), profile, { scale }), SCREEN, { x: 137, y: 411 })
    const found = locatePanel(frame, profile)
    expect(Math.max(...errors(found, region, frame))).toBeLessThan(scale)
    const first = firstCandidates(readBoard(frame, found ?? region, profile), profile)
    expect(first).toMatchObject({ ok: true, status: 'verified' })
    expect(first.ok && first.candidates).toEqual([roundsOf(CODE).map((round) => round.winner)])
  })

  // 색이 번지면 작은 동그라미가 네모에 가까워진다.
  test.each([[136, 410], [137, 410], [136, 411], [137, 411]])('0.6배로 작고 색이 번져도 찾는다: %s, %s', (x, y) => {
    const { frame, region } = placeInScreen(drawPanel(roundsOf(CODE), profile, { scale: 0.6 }), SCREEN, { x, y })
    expect(Math.max(...errors(locatePanel(smearColor(frame), profile), region, frame))).toBeLessThan(1)
  })

  test('가장자리가 1px 잘려도 배율을 그대로 잰다', () => {
    const panel = drawPanel(roundsOf(CODE), profile, { scale: 0.8 })
    const { frame } = placeInScreen(panel, SCREEN, { x: 0, y: 300 })
    const cut: FrameImage = { ...frame, data: frame.data.map((_, index) => frame.data[index + 4] ?? 0) }
    const region = { x: -1 / SCREEN.width, y: 300 / SCREEN.height, width: panel.width / SCREEN.width, height: panel.height / SCREEN.height }
    expect(Math.max(...errors(locatePanel(cut, profile), region, cut))).toBeLessThan(0.5)
  })

  test('한 판도 없는 화면과 어두워진 화면에서도 찾는다', () => {
    for (const [code, brightness] of [['', 1], [CODE, 0.6]] as const) {
      const { frame, region } = placeInScreen(drawPanel(roundsOf(code), profile, { brightness }), SCREEN, { x: 700, y: 50 })
      expect(Math.max(...errors(locatePanel(frame, profile), region, frame))).toBeLessThan(1)
    }
  })

  test('로드 판이 없거나 기준점이 가려지면 찾지 못했다고 한다', () => {
    const blank: FrameImage = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) }
    expect(locatePanel(blank, profile)).toBeNull()
    const covered = drawPanel(roundsOf(CODE), profile, { cover: { x: 125, y: 0, width: 30, height: 40, color: [240, 240, 240] } })
    expect(locatePanel(placeInScreen(covered, SCREEN, { x: 10, y: 10 }).frame, profile)).toBeNull()
  })

  test('로드 판이 화면 밖으로 잘렸으면 찾지 못했다고 한다', () => {
    const { frame } = placeInScreen(drawPanel(roundsOf(CODE), profile), { width: 592, height: 170 }, { x: 0, y: 0 })
    const cut: FrameImage = { width: 592, height: 100, data: frame.data.slice(0, 592 * 100 * 4) }
    expect(locatePanel(cut, profile)).toBeNull()
  })

  test('여러 개면 큰 것을, 자리를 알려 주면 가까운 것을 고른다', () => {
    const large = placeInScreen(drawPanel(roundsOf('B'), profile), SCREEN, { x: 20, y: 20 })
    const small = placeInScreen(drawPanel(roundsOf('P'), profile, { scale: 0.7 }), SCREEN, { x: 900, y: 600 })
    const both: FrameImage = { ...large.frame, data: large.frame.data.map((level, index) => (Math.floor(index / 4 / SCREEN.width) < 300 ? level : (small.frame.data[index] ?? 0))) }
    expect(Math.max(...errors(locatePanel(both, profile), large.region, both))).toBeLessThan(1)
    expect(Math.max(...errors(locatePanel(both, profile, small.region), small.region, both))).toBeLessThan(1)
  })

  test.each([
    [30, 13, 'PPBBPBBPBPPBPBPBPPBPBPBBBPPBPBPBBPBPTPBPBBPBPPBP'],
    [36, 14, 'PPBBPBBPBPPBBBPBPPBPBPBBTPPBPBPBBPBPTPBPBBPBPPBP'],
  ])('구슬판의 플레이어, 뱅커, 타이가 기준점처럼 늘어서도 집계가 읽히는 로드 판을 고른다: 간격 %s', (pitch, radius, code) => {
    const { frame, region } = placeInScreen(drawPanel(roundsOf(CODE), profile), SCREEN, { x: 880, y: 700 })
    const both = smearColor(withBeads(frame, { x: 120, y: 60 }, pitch, radius, code))
    expect(Math.max(...errors(locatePanel(both, profile), region, both))).toBeLessThan(1)
    // 구슬판 쪽이 더 가까워도 같다.
    expect(Math.max(...errors(locatePanel(both, profile, { x: 0.05, y: 0.05, width: 0.4, height: 0.2 }), region, both))).toBeLessThan(1)
  })

  test('화면이 구슬로 가득해도 3초 안에 끝난다', () => {
    const size = { width: 1920, height: 1080 }
    const blank: FrameImage = { ...size, data: new Uint8ClampedArray(size.width * size.height * 4) }
    // 한 열에 여섯 줄씩 그리므로 여섯 줄마다 새 구슬판으로 놓는다.
    const beads = Array.from({ length: 64 * 6 }, (_, index) => 'BPBPT'[(index * 7) % 5]).join('')
    const full = Array.from({ length: 6 }, (_, band) => band * 180).reduce((frame, y) => withBeads(frame, { x: 0, y }, 30, 13, beads), blank)
    const started = performance.now()
    locatePanel(full, profile)
    expect(performance.now() - started).toBeLessThan(3000)
  }, 60_000)

  test('기준점이 없는 프로필은 찾지 않는다', () => {
    const { frame } = placeInScreen(drawPanel(roundsOf(CODE), profile), SCREEN, { x: 0, y: 0 })
    expect(locatePanel(frame, { ...profile, anchors: [] })).toBeNull()
  })
})
