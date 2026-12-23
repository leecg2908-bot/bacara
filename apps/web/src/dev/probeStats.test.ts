import { describe, expect, it } from 'vitest'
import {
  createStats,
  formatDuration,
  formatSummary,
  measureBrightness,
  recentRate,
  recordArrival,
  recordProcessed,
  recordTick,
  setHidden,
  takeSnapshot,
  takeTurn,
  updateMemory,
  type ProbeStats,
} from './probeStats.ts'

const bright = { mean: 100, black: false }
const dark = { mean: 0, black: true }
const pixels = (count: number, value: number) =>
  Array.from({ length: count }, () => [value, value, value, 255]).flat()

/** from부터 to까지 500ms마다 화면 도착, 처리, 확인을 한 번씩 한다. */
function run(s: ProbeStats, from: number, to: number) {
  for (let t = from; t <= to; t += 500) {
    s = recordTick(recordProcessed(recordArrival(s, t, 1280, 720), t, bright), t)
  }
  return s
}

describe('measureBrightness', () => {
  it('검은 화면과 색이 있는 화면을 구분한다', () => {
    expect(measureBrightness(pixels(100, 0))).toEqual({ mean: 0, black: true })
    expect(measureBrightness([0, 255, 0, 255]).black).toBe(false)
    expect(measureBrightness(pixels(1, 255)).mean).toBeCloseTo(255)
  })

  it('어두운 점이 98% 이상일 때만 검은 화면이다', () => {
    expect(measureBrightness([...pixels(98, 0), ...pixels(2, 200)]).black).toBe(true)
    expect(measureBrightness([...pixels(97, 0), ...pixels(3, 200)]).black).toBe(false)
  })

  it('픽셀이 없으면 검은 화면이다', () => {
    expect(measureBrightness([])).toEqual({ mean: 0, black: true })
  })
})

describe('takeTurn', () => {
  it('초당 30장이 들어와도 초당 2장을 고른다', () => {
    let nextDue = 0
    let taken = 0
    for (let i = 0; i < 300; i += 1) {
      const turn = takeTurn((i * 1000) / 30, nextDue)
      nextDue = turn.nextDue
      if (turn.take) taken += 1
    }
    expect(taken).toBe(20)
  })

  it('오래 쉰 뒤에 몰아서 처리하지 않는다', () => {
    const first = takeTurn(10_000, 500)
    expect(first).toEqual({ take: true, nextDue: 10_500 })
    expect(takeTurn(10_030, first.nextDue).take).toBe(false)
  })
})

describe('초당 장수와 간격', () => {
  it('최근 10초의 초당 장수를 구하고 10초 전에는 최저값을 내지 않는다', () => {
    const early = run(createStats(0, false), 500, 9_500)
    expect(early.minRate).toBeNull()
    const later = run(early, 10_000, 20_000)
    expect(recentRate(later, 20_000)).toBe(2)
    expect(later.minRate).toBe(2)
  })

  it('처리가 끊기면 최저값과 가장 긴 간격에 남는다', () => {
    let s = run(createStats(0, false), 500, 10_000)
    for (let t = 10_500; t <= 16_000; t += 500) s = recordTick(s, t)
    s = run(s, 16_500, 30_000)
    expect(s.minRate).toBeCloseTo(0.8)
    expect(s.longestFrameGapMs).toBe(6_500)
    expect(recentRate(s, 30_000)).toBe(2)
  })

  it('새 화면이 없어도 확인이 계속되면 "새 화면 없음"이고 타이머 간격은 짧다', () => {
    let s = run(createStats(0, false), 500, 1_000)
    for (let t = 1_500; t <= 8_000; t += 500) s = recordTick(s, t)
    const snapshot = takeSnapshot(s, 8_000)
    expect(snapshot.flow).toBe('no-new-frame')
    expect(snapshot.noFrameMs).toBe(5_000)
    expect(snapshot.longestTickGapMs).toBe(500)
    expect(snapshot.longestFrameGapMs).toBe(7_000)
    expect(snapshot.blackCount).toBe(0)
  })

  it('첫 화면 전에는 기다리는 중이다', () => {
    expect(takeSnapshot(createStats(0, false), 1_000)).toMatchObject({
      flow: 'waiting',
      blackRatio: null,
      averageMean: null,
    })
  })

  it('화면 크기가 바뀐 횟수를 센다', () => {
    let s = createStats(0, false)
    s = recordArrival(s, 1, 100, 50)
    s = recordArrival(s, 2, 100, 50)
    s = recordArrival(s, 3, 200, 50)
    expect(takeSnapshot(s, 3)).toMatchObject({ width: 200, height: 50, sizeChanges: 1, arrived: 3 })
  })
})

describe('가려진 탭', () => {
  it('가려진 시간과 그동안 처리한 장수를 따로 센다', () => {
    let s = run(createStats(0, false), 500, 2_000)
    s = setHidden(s, true, 2_200)
    s = run(s, 2_500, 5_000)
    s = setHidden(s, false, 5_200)
    s = run(s, 5_500, 6_000)
    expect(s.hiddenMs).toBe(3_000)
    expect(s.hiddenProcessed).toBe(6)
    expect(s.processed).toBe(12)
  })
})

describe('요약', () => {
  it('메모리의 시작값, 현재값, 최고값을 남긴다', () => {
    let memory = updateMemory(null, 10)
    memory = updateMemory(memory, 30)
    memory = updateMemory(memory, 20)
    expect(memory).toEqual({ start: 10, current: 20, peak: 30 })
    expect(updateMemory(null, null)).toBeNull()
  })

  it('숫자 요약을 글자로 만든다', () => {
    const s = recordProcessed(recordArrival(createStats(0, false), 500, 800, 600), 500, dark)
    const text = formatSummary(takeSnapshot(s, 1_000), {
      method: '방식',
      surface: '탭',
      userAgent: 'UA',
      memory: null,
      state: '끝남',
    })
    expect(text).toContain('처리한 장수: 1장')
    expect(text).toContain('검은 화면 비율: 100.0% (1/1장)')
    expect(text).toContain('화면 크기: 800×600')
    expect(text).toContain('이 브라우저는 지원하지 않음')
    expect(text).toContain('브라우저: UA')
  })

  it('경과 시간을 분과 초로 쓴다', () => {
    expect(formatDuration(1_805_900)).toBe('30분 05초')
  })
})
