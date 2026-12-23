import { describe, expect, it } from 'vitest'
import type { Region } from '@scoreboard/vision'
import { WHOLE, contains, edgesIn, gridPath, handlePoint, moveHandle, partOf, viewAround } from './regionGeometry.ts'
import type { Handle } from './regionGeometry.ts'

const source = { width: 1000, height: 500 }
const regionOf = (left: number, top: number, right: number, bottom: number): Region => ({
  x: left / source.width,
  y: top / source.height,
  width: (right - left) / source.width,
  height: (bottom - top) / source.height,
})
/** 왼쪽, 위, 오른쪽, 아래의 화소 위치 */
const edges = ({ x, y, width, height }: Region) =>
  [x * source.width, y * source.height, (x + width) * source.width, (y + height) * source.height].map((edge) => Math.round(edge * 1000) / 1000)
const moved = (region: Region, handle: Handle, x: number, y: number) => edges(moveHandle(region, handle, { x, y }, source))

const REGION = regionOf(200, 100, 700, 300)

describe('손잡이로 영역 바꾸기', () => {
  it.each([
    ['topLeft', [210, 95, 700, 300]],
    ['topRight', [200, 95, 710, 300]],
    ['bottomLeft', [210, 100, 700, 295]],
    ['bottomRight', [200, 100, 710, 295]],
    ['move', [210, 95, 710, 295]],
  ] as const)('%s는 자기 쪽만 옮긴다', (handle, expected) => {
    expect(moved(REGION, handle, 10, -5)).toEqual(expected)
  })

  it('모서리는 화면 밖으로 나가지 않는다', () => {
    expect(moved(REGION, 'topLeft', -900, -900)).toEqual([0, 0, 700, 300])
    expect(moved(REGION, 'bottomRight', 900, 900)).toEqual([200, 100, 1000, 500])
  })

  it('전체를 옮기면 화면 끝에서 멈추고 크기는 그대로다', () => {
    expect(moved(REGION, 'move', -900, -900)).toEqual([0, 0, 500, 200])
    expect(moved(REGION, 'move', 900, 900)).toEqual([500, 300, 1000, 500])
  })

  // 자동으로 찾은 자리는 로드 판의 가장자리가 잘렸을 때 화면 끝을 조금 넘는다. 자르면 배율이 달라진다.
  it('화면 끝을 조금 넘은 자리는 다른 쪽을 옮겨도 그대로고, 더 나가지 않는다', () => {
    const left = regionOf(-4, 100, 596, 300)
    expect(moved(left, 'move', 0, 5)).toEqual([-4, 105, 596, 305])
    expect(moved(left, 'topLeft', 0, 5)).toEqual([-4, 105, 596, 300])
    expect(moved(left, 'move', -10, 0)).toEqual([-4, 100, 596, 300])
    expect(moved(left, 'bottomLeft', -10, 0)).toEqual([-4, 100, 596, 300])
    expect(moved(left, 'topLeft', 6, 0)).toEqual([2, 100, 596, 300])
    const right = regionOf(404, 100, 1004, 300)
    expect(moved(right, 'move', 10, 5)).toEqual([404, 105, 1004, 305])
    expect(moved(right, 'bottomRight', 10, 5)).toEqual([404, 100, 1004, 305])
  })

  it('80×24화소보다 작아지지 않는다', () => {
    expect(moved(REGION, 'topLeft', 900, 900)).toEqual([620, 276, 700, 300])
    expect(moved(REGION, 'topRight', -900, 900)).toEqual([200, 276, 280, 300])
    expect(moved(REGION, 'bottomLeft', 900, -900)).toEqual([620, 100, 700, 124])
    expect(moved(REGION, 'bottomRight', -900, -900)).toEqual([200, 100, 280, 124])
  })

  it('이미 최소보다 작은 영역도 화면 안에 둔다', () => {
    const small = regionOf(0, 0, 30, 10)
    const tail = regionOf(970, 490, 1000, 500)
    for (const handle of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'move'] as const) {
      for (const region of [small, tail]) {
        for (const step of [-20, 20]) {
          const [left = -1, top = -1, right = 2000, bottom = 2000] = moved(region, handle, step, step)
          expect(Math.min(left, top, 1000 - right, 500 - bottom, right - left, bottom - top), `${handle} ${step}`).toBeGreaterThanOrEqual(0)
        }
      }
    }
  })

  it('1화소씩 여러 번 움직여도 오차가 쌓이지 않는다', () => {
    let region = REGION
    for (let count = 0; count < 100; count += 1) region = moveHandle(region, 'topLeft', { x: 1, y: 1 }, source)
    for (let count = 0; count < 100; count += 1) region = moveHandle(region, 'topLeft', { x: -1, y: -1 }, source)
    expect(edges(region)).toEqual(edges(REGION))
  })
})

it('손잡이의 위치를 공유 화면의 화소로 알려 준다', () => {
  const region = regionOf(200.4, 100.6, 700, 300)
  expect(handlePoint(region, 'topLeft', source)).toEqual({ x: 200, y: 101 })
  expect(handlePoint(region, 'topRight', source)).toEqual({ x: 700, y: 101 })
  expect(handlePoint(region, 'bottomLeft', source)).toEqual({ x: 200, y: 300 })
  expect(handlePoint(region, 'bottomRight', source)).toEqual({ x: 700, y: 300 })
  expect(handlePoint(region, 'move', source)).toEqual({ x: 200, y: 101 })
  // 화면 끝을 넘은 자리는 화면 끝으로 알려 준다.
  expect(handlePoint(regionOf(-4, -2, 1003, 300), 'topLeft', source)).toEqual({ x: 0, y: 0 })
  expect(handlePoint(regionOf(-4, -2, 1003, 300), 'topRight', source)).toEqual({ x: 1000, y: 0 })
})

describe('크게 볼 범위', () => {
  it('영역 둘레에 네 방향이 같은 여백을 둔다', () => {
    const [left = 0, top = 0, right = 0, bottom = 0] = edges(viewAround(REGION, source))
    const margin = 200 - left
    expect(margin).toBeGreaterThan(0)
    expect([100 - top, right - 700, bottom - 300].map((side) => Math.round(side))).toEqual([margin, margin, margin].map((side) => Math.round(side)))
  })

  it('화면 끝에 붙은 영역도 손잡이 자리가 남는다', () => {
    const [left = 0, top = 0, right = 0, bottom = 0] = edges(viewAround(regionOf(0, 0, 1000, 500), source))
    expect(Math.min(-left, -top, right - 1000, bottom - 500)).toBeGreaterThan(0)
  })

  it('영역이 보이는 범위 안에 있는지 안다', () => {
    expect(contains(viewAround(REGION, source), REGION)).toBe(true)
    expect(contains(WHOLE, REGION)).toBe(true)
    expect(contains(REGION, REGION)).toBe(true)
    expect(contains(REGION, moveHandle(REGION, 'bottomRight', { x: 1, y: 0 }, source))).toBe(false)
    expect(contains(REGION, moveHandle(REGION, 'move', { x: 0, y: -1 }, source))).toBe(false)
  })
})

it('보이는 범위 안에서 영역의 네 변이 놓일 자리를 백분율로 구한다', () => {
  expect(edgesIn(WHOLE, REGION)).toEqual({ left: 20, top: 20, right: 70, bottom: 60 })
  const view = regionOf(100, 0, 900, 400)
  const { left, top, right, bottom } = edgesIn(view, REGION)
  expect([left, top, right, bottom].map((edge) => Math.round(edge * 1000) / 1000)).toEqual([12.5, 25, 75, 75])
})

it('로드 판 안의 위치를 화면에서의 위치로 바꾼다', () => {
  expect(edges(partOf(REGION, { x: 0.1, y: 0.5, width: 0.4, height: 0.25 }))).toEqual([250, 200, 450, 250])
})

it('칸의 경계를 선으로 잇는다', () => {
  expect(gridPath({ x: 0.1, y: 0.5, width: 0.2, height: 0.5 }, { columns: 2, rows: 1 }, { width: 100, height: 40 })).toBe(
    'M10 20v20M20 20v20M30 20v20M10 20h20M10 40h20',
  )
})
