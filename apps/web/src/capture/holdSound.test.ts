import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playHoldSound } from './holdSound.ts'

/** 소리를 내지 않고 예약한 음과 음량만 적는다. */
class SilentContext {
  static opened: SilentContext[] = []
  currentTime = 5
  destination = {}
  tones: Array<{ from: number; to: number }> = []
  levels: number[] = []
  closed = 0

  constructor() {
    SilentContext.opened.push(this)
  }
  createOscillator() {
    const tone = { from: NaN, to: NaN }
    this.tones.push(tone)
    return {
      frequency: { value: 0 },
      connect: <T>(next: T) => next,
      start: (at: number) => void (tone.from = at),
      stop: (at: number) => void (tone.to = at),
    }
  }
  createGain() {
    const set = (level: number) => void this.levels.push(level)
    return { gain: { setValueAtTime: set, linearRampToValueAtTime: set }, connect: <T>(next: T) => next }
  }
  close() {
    this.closed += 1
    return Promise.resolve()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  SilentContext.opened = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('짧은 음 두 번을 0.4초 안에 작게 내고, 끝난 뒤에 닫는다', () => {
  vi.stubGlobal('AudioContext', SilentContext)
  playHoldSound()
  const [context] = SilentContext.opened
  const [first, second] = context!.tones
  expect(context!.tones).toHaveLength(2)
  expect(first!.from).toBe(5)
  expect(second!.from).toBeGreaterThanOrEqual(first!.to)
  expect(second!.to - first!.from).toBeLessThanOrEqual(0.4)
  expect(Math.max(...context!.levels)).toBeGreaterThan(0)
  expect(Math.max(...context!.levels)).toBeLessThanOrEqual(0.2)

  vi.advanceTimersByTime(400)
  expect(context!.closed).toBe(0)
  vi.runAllTimers()
  expect(context!.closed).toBe(1)
})

it.each([
  ['없으면', undefined],
  [
    '막혀 있으면',
    class {
      constructor() {
        throw new DOMException('blocked', 'NotAllowedError')
      }
    },
  ],
])('AudioContext가 %s 조용히 넘어간다', (_, value) => {
  vi.stubGlobal('AudioContext', value)
  expect(() => playHoldSound()).not.toThrow()
})
