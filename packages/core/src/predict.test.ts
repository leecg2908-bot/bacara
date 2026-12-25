import { describe, expect, it } from 'vitest'
import { exactOdds } from './exactOdds.ts'
import { normalizeProbabilities, predictNextProbabilities, THEORETICAL_PROBABILITY } from './predict.ts'
import { createShoeState, observeCards } from './shoeState.ts'

describe('predictNextProbabilities', () => {
  it('카드가 없으면 이론값이다', () => {
    const result = predictNextProbabilities([{}, {}])
    expect(result).toMatchObject({ basis: 'theoretical', observedRounds: 0, observedCards: 0, remainingCards: 416 })
    expect(result.probabilities).toEqual(THEORETICAL_PROBABILITY)
  })

  it('카드 달린 판만 슈에서 빼 정확 확률을 계산한다', () => {
    const hand = [0, 0, 0, 0]
    const result = predictNextProbabilities([{ cards: hand }, {}, { cards: [9, 8, 7, 6] }])
    expect(result).toMatchObject({ basis: 'exact', observedRounds: 2, observedCards: 8, remainingCards: 408 })
    const state = observeCards(observeCards(createShoeState(), hand), [9, 8, 7, 6])
    expect(result.probabilities).toEqual(exactOdds(state.counts))
  })

  it('재고를 넘는 판은 무시한다', () => {
    const result = predictNextProbabilities([{ cards: [1, 1, 1, 1] }, { cards: [1, 1, 1, 1] }], 1)
    expect(result.observedRounds).toBe(1)
  })
})

describe('normalizeProbabilities', () => {
  it('합이 1이 되게 고른다', () => {
    expect(normalizeProbabilities({ banker: 2, player: 1, tie: 1 })).toEqual({ banker: 0.5, player: 0.25, tie: 0.25 })
  })
  it('형식이 틀리면 null이다', () => {
    expect(normalizeProbabilities(null)).toBeNull()
    expect(normalizeProbabilities({ banker: -1, player: 1, tie: 1 })).toBeNull()
    expect(normalizeProbabilities({ banker: 0, player: 0, tie: 0 })).toBeNull()
    expect(normalizeProbabilities({ banker: 1, player: 1 })).toBeNull()
  })
})
