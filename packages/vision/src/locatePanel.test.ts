import { describe, expect, test } from 'vitest'
import { firstCandidates } from './crossCheck.ts'
import { locatePanel } from './locatePanel.ts'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readBoard } from './readBoard.ts'
import { drawPanel, placeInScreen, roundsOf } from './testing/drawPanel.ts'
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

describe('로드 판 찾기', () => {
  test.each([0.7, 1, 1.35, 2])('화면 어디에 있어도 찾아 바로 읽을 수 있다: %s배', (scale) => {
    const { frame, region } = placeInScreen(drawPanel(roundsOf(CODE), profile, { scale }), SCREEN, { x: 137, y: 411 })
    const found = locatePanel(frame, profile)
    expect(Math.max(...errors(found, region, frame))).toBeLessThan(scale)
    const first = firstCandidates(readBoard(frame, found ?? region, profile), profile)
    expect(first).toMatchObject({ ok: true, status: 'verified' })
    expect(first.ok && first.candidates).toEqual([roundsOf(CODE).map((round) => round.winner)])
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

  test('기준점이 없는 프로필은 찾지 않는다', () => {
    const { frame } = placeInScreen(drawPanel(roundsOf(CODE), profile), SCREEN, { x: 0, y: 0 })
    expect(locatePanel(frame, { ...profile, anchors: [] })).toBeNull()
  })
})
