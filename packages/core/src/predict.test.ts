import { describe, expect, it } from 'vitest'
import { exactOdds } from './exactOdds.ts'
import { readHand } from './handCards.ts'
import { normalizeProbabilities, predictNextProbabilities, THEORETICAL_PROBABILITY } from './predict.ts'
import { createShoeState, observeCards } from './shoeState.ts'

/** 슈의 카드를 정해진 순서로 늘어놓고 네 장씩 끊은 판. 재고를 끝까지 쓰는 기록을 만든다. */
function fourCardRounds(decks: number): Array<{ cards: number[] }> {
  const deck = createShoeState(decks).counts.flatMap((count, value) => new Array<number>(count).fill(value))
  return Array.from({ length: Math.floor(deck.length / 4) }, (_, index) => ({ cards: deck.slice(index * 4, index * 4 + 4) }))
}

/** 시드로 섞은 8덱 슈를 드로우 룰대로 끝까지 나눈 판. */
function dealtShoe(seed: number): Array<{ cards: number[] }> {
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const deck = createShoeState().counts.flatMap((count, value) => new Array<number>(count).fill(value))
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  const rounds: Array<{ cards: number[] }> = []
  let at = 0
  while (deck.length - at >= 6) {
    const cards = [4, 5, 6].map((length) => deck.slice(at, at + length)).find((hand) => readHand(hand) !== null)
    if (!cards) throw new Error(`seed ${seed}: no legal hand at ${at}`)
    rounds.push({ cards })
    at += cards.length
  }
  return rounds
}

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

  it('남은 카드가 6장보다 적으면 카드가 없는 경우와 다른 까닭으로 이론값을 준다', () => {
    const rounds = fourCardRounds(1)
    expect(predictNextProbabilities(rounds.slice(0, 11), 1)).toMatchObject({ basis: 'exact', remainingCards: 8 })
    const result = predictNextProbabilities(rounds.slice(0, 12), 1)
    expect(result).toMatchObject({ basis: 'tooFewLeft', observedRounds: 12, observedCards: 48, remainingCards: 4 })
    expect(result.probabilities).toEqual(THEORETICAL_PROBABILITY)
  })

  it('카드가 많이 남았을 때는 기본값에서 1%p 안이지만 슈 막바지에는 넘을 수 있다', () => {
    const seed = 8
    const rounds = dealtShoe(seed)
    const shift = (count: number) => {
      const { probabilities } = predictNextProbabilities(rounds.slice(0, count))
      return Math.max(...(['banker', 'player', 'tie'] as const).map((key) => Math.abs(probabilities[key] - THEORETICAL_PROBABILITY[key])))
    }
    for (const count of [20, 40, 60]) expect(shift(count), `seed ${seed}, ${count}판`).toBeLessThan(0.01)
    expect(predictNextProbabilities(rounds.slice(0, 79))).toMatchObject({ basis: 'exact', remainingCards: 27 })
    expect(shift(79), `seed ${seed}, 79판`).toBeGreaterThan(0.01)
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
