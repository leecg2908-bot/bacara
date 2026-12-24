// 샘플 영상(592×1280 세로 화면)의 로드 판. 위치와 색 기준은 이 영상 하나에 맞춘 값이다 (docs/validation/p0-result.md).
import type { Winner } from '@scoreboard/core'
import type { Anchor, Region, ScreenProfile } from '../types.ts'
import { evolutionDigits } from './evolutionDigits.ts'

const WIDTH = 592
const HEIGHT = 170
const part = (x: number, y: number, width: number, height: number): Region => ({
  x: x / WIDTH,
  y: y / HEIGHT,
  width: width / WIDTH,
  height: height / HEIGHT,
})

/** 샘플 영상의 고리 가운데를 열마다 재서 정했다. 0.02px만 틀려도 41번째 열에서는 1px 가까이 어긋난다. */
const CELL = 13.246
const SMALL_CELL = CELL / 2
const COLUMNS = 41
const DERIVED_COLUMNS = 26
/** 첫 칸의 가운데를 받아 6행짜리 로드의 영역을 만든다. */
const road = (centerX: number, centerY: number, cell: number, columns: number) =>
  part(centerX - cell / 2, centerY - cell / 2, cell * columns, cell * 6)

const COUNTS = { x: 0, width: 256 }
const count = (from: number, to: number) => [(from - COUNTS.x) / COUNTS.width, (to - COUNTS.x) / COUNTS.width] as const
/** 집계 앞의 P, B, T 동그라미. 샘플 영상의 8장면에서 가운데가 0.05px 안에서 같았다. */
const anchor = (color: Winner, x: number, y: number, diameter: number): Anchor => ({ color, x: x / WIDTH, y: y / HEIGHT, diameter: diameter / WIDTH })
const ASK = { x: 365, width: 211 }
const ask = (center: number) => (center - ASK.x) / ASK.width

export const evolutionSpeedMobile: ScreenProfile = {
  id: 'evolution-speed-mobile',
  name: 'Evolution Speed Baccarat',
  version: 1,
  readTarget: 'big_road',
  panelSize: { width: WIDTH, height: HEIGHT },
  columns: COLUMNS,
  derivedColumns: DERIVED_COLUMNS,
  scrollUnit: 'column',
  tailRule: 'unverified',
  parts: {
    main: road(15.87, 50.14, CELL, COLUMNS),
    counts: part(COUNTS.x, 8, COUNTS.width, 20),
    eye: road(12.4, 133, SMALL_CELL, DERIVED_COLUMNS),
    small: road(198, 133, SMALL_CELL, DERIVED_COLUMNS),
    cockroach: road(383.3, 133, SMALL_CELL, DERIVED_COLUMNS),
    askRoad: part(ASK.x, 8, ASK.width, 20),
  },
  anchors: [anchor('player', 71.7, 18.4, 24.4), anchor('banker', 140.1, 18.5, 25), anchor('tie', 208.8, 18.6, 23.3)],
  palette: {
    banker: { h: 355, s: 0.45, v: 0.2, tolerance: 25 },
    player: { h: 215, s: 0.45, v: 0.2, tolerance: 25 },
    tie: { h: 150, s: 0.45, v: 0.2, tolerance: 30 },
    empty: { v: 0.05, tolerance: 0.2 },
  },
  // 판 수는 세 자리까지 커진다. 바로 뒤의 P 동그라미는 59.5부터다.
  countAreas: { total: count(22, 58), player: count(89, 122), banker: count(157, 190), tie: count(226, 250) },
  digits: evolutionDigits,
  askMarks: {
    player: { eye: ask(378), small: ask(403), cockroach: ask(428) },
    banker: { eye: ask(511), small: ask(537), cockroach: ask(563) },
  },
  pairMarks: { banker: 'bottom-right', player: 'top-left' },
  status: 'experimental',
  enabled: true,
}
