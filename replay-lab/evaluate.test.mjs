import { describe, expect, it } from 'vitest'
import { dealShoe, interval, meanOf, originalRounds, random, scoreShoe, verdict } from './evaluate.mjs'
import { base, checkedRounds, outcomes, timeline } from './logic.js'

describe('모의 슈', () => {
  it('시드와 번호가 같으면 같은 슈, 다르면 다른 슈다', () => {
    expect(dealShoe(7)).toEqual(dealShoe(7))
    expect(dealShoe(7)).not.toEqual(dealShoe(8))
    expect(dealShoe(7)).not.toEqual(dealShoe(7, 1))
  })

  it('추가 카드 규칙과 8덱의 카드 수를 지키고, 컷 카드까지 나눈다', () => {
    for (let index = 0; index < 50; index++) {
      const rounds = dealShoe(index)
      expect(() => checkedRounds(rounds), `슈 ${index}`).not.toThrow()
      const used = rounds.reduce((sum, { cards }) => sum + cards.length, 0)
      // 416장에서 컷 카드 뒤의 14장과 처음에 버린 2~11장을 빼고, 마지막 두 판이 컷 카드를 넘길 수 있다.
      expect(used, `슈 ${index}`).toBeGreaterThanOrEqual(416 - 14 - 11)
      expect(used, `슈 ${index}`).toBeLessThanOrEqual(416 - 2)
    }
  })

  it('결과의 비율이 기본 확률과 맞는다', () => {
    const counts = outcomes.map(() => 0)
    for (let index = 0; index < 1500; index++) for (const { outcome } of dealShoe(index)) counts[outcomes.indexOf(outcome)]++
    const n = counts.reduce((sum, count) => sum + count, 0)
    expect(n).toBeGreaterThan(110_000)
    base.forEach((p, k) => expect(Math.abs(counts[k] / n - p), outcomes[k]).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / n)))
  })
})

it('세 방식을 같은 판에서 비교하고, 차이는 따로 계산한 브라이어 점수와 같다', () => {
  const rounds = dealShoe(3)
  const rows = timeline(rounds)
  const brier = (key, from = 0, to = rounds.length) =>
    rounds.slice(from, to).reduce((sum, { outcome }, i) => sum + rows[from + i][key].reduce((all, p, k) => all + (p - (outcomes[k] === outcome ? 1 : 0)) ** 2, 0), 0)
  const result = scoreShoe(3)
  expect(result.rounds).toBe(rounds.length)
  expect(result.prior).toBeCloseTo(brier('prior'), 9)
  for (const key of ['trend', 'shoe']) {
    expect(result[key].n, key).toBe(rounds.length)
    expect(result[key].sum, key).toBeCloseTo(brier(key) - brier('prior'), 9)
  }
  expect(result.window.n).toBe(34)
  expect(result.window.sum).toBeCloseTo(brier('trend', 10, 44) - brier('prior', 10, 44), 9)
})

describe('구간', () => {
  it('판이 많은 슈를 그만큼 크게 세고, 같은 시드면 같은 구간이다', () => {
    const items = [{ sum: 3, n: 1 }, { sum: 0, n: 2 }]
    expect(meanOf(items)).toBe(1)
    expect(interval(items)).toEqual(interval(items))
    expect(interval([{ sum: 4, n: 2 }, { sum: 2, n: 1 }])).toEqual([2, 2])
  })

  it('표본이 많으면 정규 근사와 거의 같다', () => {
    const next = random(1)
    const items = Array.from({ length: 400 }, () => ({ sum: next() < 0.5 ? -1 : 1, n: 1 }))
    const mean = meanOf(items)
    const half = 1.96 * Math.sqrt((1 - mean ** 2) / items.length)
    const [low, high] = interval(items)
    expect(Math.abs(low - (mean - half))).toBeLessThan(0.01)
    expect(Math.abs(high - (mean + half))).toBeLessThan(0.01)
  })

  it('구간이 0을 걸치면 낫다거나 나쁘다고 하지 않는다', () => {
    expect(verdict([-0.1, 0.2])).toBe('차이가 있다고 할 수 없음')
    expect(verdict([0.1, 0.2])).toBe('기본 확률보다 나쁨')
    expect(verdict([-0.2, -0.1])).toBe('기본 확률보다 나음')
  })
})

it('원본 34판의 차이는 우연으로 볼 수 있는 범위다', () => {
  const rounds = originalRounds()
  expect(rounds).toHaveLength(34)
  expect(meanOf(rounds)).toBeCloseTo(0.5416949128675631 - 0.5357636861936549, 12)
  const [low, high] = interval(rounds)
  expect(low).toBeLessThan(0)
  expect(high).toBeGreaterThan(0)
})
