// 한 장면에서 로드 판 전체를 읽는다.
import type { AskRoadOutcome, AskRoadResult, DerivedRoadName, MainWinner, RoadColor } from '@scoreboard/core'
import { cropPanel, eachPixel, toBox, withBrightness } from './panel.ts'
import type { Box, Hsv } from './panel.ts'
import { ROWS, brightnessOf, matches, readCells } from './readCells.ts'
import { readCounts } from './readCounts.ts'
import type { BoardSnapshot, ColorRange, FrameImage, Region, ScreenProfile } from './types.ts'

/**
 * 중국점은 표시가 작고 흐려서 화소 수 대신 칸 가운데의 색의 세기(채도×밝기)를 더한다.
 * 샘플 영상에서 빈칸의 99.9%는 0.012 이하, 표시가 있는 칸의 99.9%는 0.02 이상이다.
 */
const DERIVED_STRENGTH = 0.018
const DERIVED_LOOK = 0.6
/** 흐려진 표시도 세도록 색 기준의 채도와 밝기를 낮춘다. */
const DERIVED_SOFTEN = 0.67
const ASK_SHARE = 0.04
/**
 * 로드 판이 기준 크기의 이 배율보다 작으면 숫자와 작은 표시를 읽지 못하고, 뱅커의 빨강에 덮인 타이가 초록 기운도 없이 사라지기도 한다.
 * 그린 화면에서는 0.55배까지 그랬다. 화면을 키우라는 안내도 이 값을 쓴다.
 */
export const LEAST_SCALE = 0.6

interface Marks {
  red: ColorRange
  blue: ColorRange
}

function dominant(panel: FrameImage, box: Box, { red, blue }: Marks, weigh: (color: Hsv) => number, minimum: number): RoadColor | null {
  let reds = 0
  let blues = 0
  let all = 0
  eachPixel(panel, box, (color) => {
    all += 1
    if (matches(color, red)) reds += weigh(color)
    else if (matches(color, blue)) blues += weigh(color)
  })
  return all === 0 || !(Math.max(reds, blues) / all >= minimum) ? null : reds > blues ? 'red' : 'blue'
}

function readDerived(panel: FrameImage, profile: ScreenProfile, name: DerivedRoadName) {
  const part = profile.parts[name]
  if (!part) return null
  const area = toBox(part, profile.panelSize)
  const step = area.height / ROWS
  const size = step * DERIVED_LOOK
  const soften = (range: ColorRange): ColorRange => ({ ...range, s: range.s * DERIVED_SOFTEN, v: range.v * DERIVED_SOFTEN })
  const marks: Marks = { red: soften(profile.palette.banker), blue: soften(profile.palette.player) }
  return Array.from({ length: profile.derivedColumns * ROWS }, (_, index) => {
    const col = Math.floor(index / ROWS)
    const row = index % ROWS
    const box = { x: area.x + (col + 0.5) * step - size / 2, y: area.y + (row + 0.5) * step - size / 2, width: size, height: size }
    return { col, row, color: dominant(panel, box, marks, (color) => color.s * color.v, DERIVED_STRENGTH) }
  }).flatMap(({ col, row, color }) => (color ? [{ col, row, color }] : []))
}

function readAsk(panel: FrameImage, profile: ScreenProfile): AskRoadResult | null {
  const part = profile.parts.askRoad
  const marks = profile.askMarks
  if (!part || !marks) return null
  const area = toBox(part, profile.panelSize)
  // 버튼 바탕도 빨강과 파랑이라 표시처럼 밝은 색만 본다.
  const bright: Marks = { red: { ...profile.palette.banker, v: 0.7 }, blue: { ...profile.palette.player, v: 0.7 } }
  const outcome = (winner: MainWinner): AskRoadOutcome => {
    const color = (name: DerivedRoadName) => {
      const size = area.height * 0.9
      const x = area.x + marks[winner][name] * area.width - size / 2
      return dominant(panel, { x, y: area.y + (area.height - size) / 2, width: size, height: size }, bright, () => 1, ASK_SHARE)
    }
    return { eye: color('eye'), small: color('small'), cockroach: color('cockroach') }
  }
  return { banker: outcome('banker'), player: outcome('player') }
}

export function readBoard(frame: FrameImage, region: Region, profile: ScreenProfile): BoardSnapshot {
  const cropped = cropPanel(frame, region, profile.panelSize)
  // 신뢰도는 원래 밝기로 정하고, 나머지는 흰 글자가 흰색이 되도록 밝기를 되돌린 뒤 읽는다.
  const panel = withBrightness(cropped, brightnessOf(cropped, profile))
  const counts = readCounts(panel, profile)
  const eye = readDerived(panel, profile, 'eye')
  const small = readDerived(panel, profile, 'small')
  const cockroach = readDerived(panel, profile, 'cockroach')
  const reading = readCells(cropped, profile)
  // 타이 표시가 집계보다 적을 때, 작은 화면에서는 한 칸에 쌓인 것인지 표시가 사라진 것인지 알 수 없다. 둘 다 후보에 남긴다.
  const isSmall = region.width * frame.width < profile.panelSize.width * LEAST_SCALE
  if (isSmall && counts && counts.tie > reading.cells.filter((cell) => cell.tieMark).length) {
    for (const cell of reading.cells) if (cell.winner === 'banker' && !cell.tieMark) cell.faintTie = true
  }
  return {
    ...reading,
    counts,
    derived: eye && small && cockroach ? { eye, small, cockroach } : null,
    askRoad: readAsk(panel, profile),
  }
}

/** 캡처가 막힌 화면은 전체가 검게 나온다. 어두운 테마의 로드 판과 구분하려고 가장 밝은 곳을 본다. */
export function isBlackFrame(frame: FrameImage): boolean {
  const step = Math.max(1, Math.floor((frame.width * frame.height) / 20_000))
  let bright = 0
  let all = 0
  for (let index = 0; index < frame.width * frame.height; index += step) {
    const at = index * 4
    all += 1
    if (Math.max(frame.data[at] ?? 0, frame.data[at + 1] ?? 0, frame.data[at + 2] ?? 0) > 24) bright += 1
  }
  return all === 0 || bright / all < 0.001
}
