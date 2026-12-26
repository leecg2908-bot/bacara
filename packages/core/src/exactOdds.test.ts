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

  it.each([
    [[100, 30, 32, 20, 32, 32, 0, 0, 0, 0]],
    [[100, 0, 0, 0, 0, 32, 25, 32, 32, 18]],
    [[0, 30, 0, 20, 32, 0, 25, 32, 0, 18]],
    [[7, 0, 3, 0, 1, 0, 2, 0, 5, 1]],
  ])('readHand로 한 장씩 나눠 준 열거와 맞는다: %j', (counts) => {
    const left = [...counts]
    const dealt: number[] = []
    const tally = { banker: 0, player: 0, tie: 0 }
    const deal = (weight: number, remaining: number): void => {
      const hand = readHand(dealt)
      if (hand) {
        tally[hand.winner] += weight
        return
      }
      for (let value = 0; value < 10; value += 1) {
        const count = left[value]!
        if (count === 0) continue
        left[value] = count - 1
        dealt.push(value)
        deal((weight * count) / remaining, remaining - 1)
        dealt.pop()
        left[value] = count
      }
    }
    deal(1, counts.reduce((total, count) => total + count, 0))
    const exact = exactOdds(counts)
    for (const key of ['banker', 'player', 'tie'] as const) expect(exact[key]).toBeCloseTo(tally[key], 12)
  })

  it('잘못된 입력은 RangeError다', () => {
    expect(() => exactOdds([1, 2, 3])).toThrow(RangeError)
    expect(() => exactOdds([5, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toThrow(RangeError)
    expect(() => exactOdds([-1, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toThrow(RangeError)
    expect(() => exactOdds([1.5, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toThrow(RangeError)
  })
})
