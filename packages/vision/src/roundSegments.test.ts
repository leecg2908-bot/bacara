import { describe, expect, it } from 'vitest'
import { evolutionSpeedMobile } from './profiles/evolutionSpeedMobile.ts'
import { readCells } from './readCells.ts'
import { cardCoverage, DEFAULT_SEGMENT_OPTIONS, findRoundSpans } from './roundSegments.ts'

const frame = (pixels: Array<[number, number, number]>) => ({
  width: pixels.length,
  height: 1,
  data: new Uint8ClampedArray(pixels.flatMap(([r, g, b]) => [r, g, b, 255])),
})

describe('cardCoverage', () => {
  it('밝고 채도가 낮은 화소만 센다', () => {
    expect(cardCoverage(frame([[255, 255, 255], [230, 225, 220], [255, 40, 40], [20, 20, 20]]))).toBe(0.5)
  })
  it('밝아도 색이 진하면 세지 않는다', () => {
    expect(cardCoverage(frame([[255, 255, 150], [210, 255, 255]]))).toBe(0)
  })
  it('빈 화면은 0이다', () => {
    expect(cardCoverage({ width: 0, height: 0, data: new Uint8ClampedArray() })).toBe(0)
  })
})

describe('readCells 경계값', () => {
  it('크기가 0인 화면에서도 NaN 셀을 만들지 않는다', () => {
    const result = readCells({ width: 0, height: 0, data: new Uint8ClampedArray() }, evolutionSpeedMobile)
    expect(result.cells).toEqual([])
    expect(result.minConfidence).toBe(0)
  })
})

const series = (visibleSeconds: number[], length: number) =>
  Array.from({ length }, (_, time) => ({ time, coverage: visibleSeconds.includes(time) ? 0.04 : 0.003 }))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index)

describe('findRoundSpans', () => {
  it('카드가 보이는 구간마다 앞뒤 여유를 붙여 한 판으로 나눈다', () => {
    const samples = series([...range(21, 26), ...range(42, 51)], 80)
    expect(findRoundSpans(samples, 80)).toEqual([
      { start: 15, end: 30 },
      { start: 36, end: 55 },
    ])
  })
  it('짧게 사라졌다 다시 보이면 같은 판이다', () => {
    expect(findRoundSpans(series([10, 11, 13, 14, 16], 30), 30)).toHaveLength(1)
  })
  it('너무 짧은 반짝임은 판이 아니다', () => {
    expect(findRoundSpans(series([10], 30), 30)).toEqual([])
  })
  it('영상 처음과 끝에서 자르고 앞 판과 겹치지 않게 한다', () => {
    const spans = findRoundSpans(series([2, 3, 4, 9, 10, 11, 27, 28, 29], 30), 30, { ...DEFAULT_SEGMENT_OPTIONS, maxGapSeconds: 2 })
    expect(spans).toEqual([
      { start: 0, end: 8 },
      { start: 8, end: 15 },
      { start: 21, end: 30 },
    ])
  })
  it('앞 판의 tail 여유가 뒷 판의 카드 구간을 침범해 뒷 판을 삼키지 않는다', () => {
    const spans = findRoundSpans(series([13, 14, 15, 18, 19], 20), 19, { ...DEFAULT_SEGMENT_OPTIONS, maxGapSeconds: 2 })
    expect(spans).toEqual([
      { start: 7, end: 18 },
      { start: 18, end: 19 },
    ])
  })
  it('1초보다 촘촘한 표본에서도 실제 보이는 시간으로 최소 길이를 잰다', () => {
    const halfSecond = Array.from({ length: 40 }, (_, i) => {
      const time = i * 0.5
      const visible = (time >= 5 && time <= 5.5) || (time >= 10 && time <= 11.5)
      return { time, coverage: visible ? 0.05 : 0 }
    })
    expect(findRoundSpans(halfSecond, 20)).toEqual([{ start: 4, end: 15.5 }])
  })
  it('순서가 섞인 표본도 정렬해 처리하고 한 판 최대 길이를 넘기지 않는다', () => {
    const longSamples = [...series(range(10, 80), 100)].reverse()
    expect(findRoundSpans(longSamples, 100)).toEqual([{ start: 4, end: 49 }])
  })
  it('카드가 없거나 길이가 유효하지 않으면 빈 배열이다', () => {
    expect(findRoundSpans(series([], 30), 30)).toEqual([])
    expect(findRoundSpans(series([2, 3, 4], 10), 0)).toEqual([])
  })
})
