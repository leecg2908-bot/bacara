import { describe, expect, it } from 'vitest'
import { exactOdds } from './exactOdds.ts'
import { createShoeState } from './shoeState.ts'
import { readHand } from './handCards.ts'

const sum = (p: { banker: number; player: number; tie: number }) => p.banker + p.player + p.tie

describe('exactOdds', () => {
  it('풀 8덱은 알려진 이론 확률을 재현한다', () => {
    const odds = exactOdds(createShoeState(8).counts)
    expect(odds.banker).toBeCloseTo(0.458597, 5)
    expect(odds.player).toBeCloseTo(0.446247, 5)
    expect(odds.tie).toBeCloseTo(0.095156, 5)
  })

  it('합이 1이다', () => {
    expect(sum(exactOdds([5, 3, 4, 2, 6, 1, 7, 8, 2, 3]))).toBeCloseTo(1, 12)
  })

  it('입력 배열을 바꾸지 않는다', () => {
    const counts = [128, 32, 32, 32, 32, 32, 32, 32, 32, 32]
    exactOdds(counts)
    expect(counts).toEqual([128, 32, 32, 32, 32, 32, 32, 32, 32, 32])
  })

  it('구성이 치우치면 확률이 반응한다', () => {
    const noZero = exactOdds([0, 32, 32, 32, 32, 32, 32, 32, 32, 32])
    expect(noZero.tie).toBeGreaterThan(0.095156)
    const noHigh = exactOdds([128, 32, 32, 32, 32, 32, 32, 32, 0, 0])
    expect(noHigh.tie).toBeGreaterThan(0.095156)
  })

  it('몬테카를로와 5σ(0.4%p) 안에서 맞는다', () => {
    const counts = [100, 30, 32, 20, 32, 32, 25, 32, 32, 18]
    const exact = exactOdds(counts)
    let seed = 12345
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const basePool = counts.flatMap((count, value) => new Array<number>(count).fill(value))
    const trials = 400_000
    const tally = { banker: 0, player: 0, tie: 0 }
    for (let trial = 0; trial < trials; trial += 1) {
      const pool = basePool.slice()
      const dealt: number[] = []
      for (let i = 0; i < 6; i += 1) {
        const index = Math.floor(random() * pool.length)
        dealt.push(pool[index]!)
        pool[index] = pool[pool.length - 1]!
        pool.pop()
      }
      // 딜 순서대로 앞에서부터 쓰되, 필요한 장수만 읽는다.
      const length = [4, 5, 6].find((n) => readHand(dealt.slice(0, n)) !== null)!
      tally[readHand(dealt.slice(0, length))!.winner] += 1
    }
    for (const key of ['banker', 'player', 'tie'] as const) {
      expect(Math.abs(tally[key] / trials - exact[key])).toBeLessThan(0.004)
    }
  }, 30_000)

  it('잘못된 입력은 RangeError다', () => {
    expect(() => exactOdds([1, 2, 3])).toThrow(RangeError)
    expect(() => exactOdds([5, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toThrow(RangeError)
    expect(() => exactOdds([-1, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toThrow(RangeError)
    expect(() => exactOdds([1.5, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toThrow(RangeError)
  })
})
