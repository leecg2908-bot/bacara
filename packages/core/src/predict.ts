// 다음 판의 뱅커/플레이어/타이 확률 (설계 docs/planning/09-prediction-design.md).
// 기록된 카드로 슈의 남은 구성을 추적하고 드로잉 룰 전수 열거로 정확한 조건부 확률을 계산한다.
// 승부 예측이 아니며 베팅을 권하지 않는다. 값은 대개 기본값에서 ±1%p 안에 머물지만,
// 남은 카드가 1덱(52장)보다 적은 슈 막바지에는 더 크게 움직일 수 있다(측정은 설계 문서 0장).
import { exactOdds, type Probability } from './exactOdds.ts'
import { areHandCards } from './handCards.ts'
import { createShoeState, isOverdrawn, observeCards, totalCards } from './shoeState.ts'
import type { Round, Winner } from './types.ts'

export type { Probability } from './exactOdds.ts'

/** 8덱 바카라 규칙이 정하는 이론 확률. */
export const THEORETICAL_PROBABILITY: Probability = {
  banker: 0.458597,
  player: 0.446247,
  tie: 0.095156,
}

const OUTCOMES = ['banker', 'player', 'tie'] as const satisfies readonly Winner[]

export interface Prediction {
  probabilities: Probability
  /**
   * exact: 관측 카드로 계산. 나머지는 모두 이론값이다.
   * theoretical: 관측 카드가 없음. overdrawn: 한 슈에서 나올 수 없는 기록. tooFewLeft: 남은 카드가 6장보다 적음
   */
  basis: 'exact' | 'theoretical' | 'overdrawn' | 'tooFewLeft'
  /** 카드가 기록된 판 수 */
  observedRounds: number
  observedCards: number
  remainingCards: number
}

/**
 * 카드가 달린 판만 슈에서 차감한다. 카드 없는 판은 교환가능성 때문에 건너뛰어도 수학적으로 정확하다.
 * 한 슈에서 나올 수 없는 기록(다른 슈가 섞임 등)이면 어느 판이 틀렸는지 알 수 없으므로 카드로 계산하지 않는다.
 */
export function predictNextProbabilities(rounds: readonly Pick<Round, 'cards'>[], decks = 8): Prediction {
  const hands = rounds.flatMap(({ cards }) => (areHandCards(cards) ? [cards] : []))
  const observedRounds = hands.length
  const observedCards = hands.reduce((sum, cards) => sum + cards.length, 0)
  const shoe = createShoeState(decks)
  const remainingCards = Math.max(0, totalCards(shoe) - observedCards)
  const basis =
    observedCards === 0 ? 'theoretical' : isOverdrawn(rounds, decks) ? 'overdrawn' : remainingCards < 6 ? 'tooFewLeft' : 'exact'
  const probabilities =
    basis === 'exact'
      ? exactOdds(hands.reduce((state, cards) => observeCards(state, cards), shoe).counts)
      : { ...THEORETICAL_PROBABILITY }
  return { probabilities, basis, observedRounds, observedCards, remainingCards }
}

/** API나 모델이 돌려준 값이 확률 세 개인지 확인하고 합이 1이 되게 고른다. 아니면 null. */
export function normalizeProbabilities(value: unknown): Probability | null {
  if (typeof value !== 'object' || value === null) return null
  const entries = OUTCOMES.map((winner) => (value as Record<string, unknown>)[winner])
  if (!entries.every((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry) && entry >= 0)) return null
  const sum = entries.reduce((total, entry) => total + entry, 0)
  if (sum <= 0) return null
  const probabilities: Probability = { banker: 0, player: 0, tie: 0 }
  OUTCOMES.forEach((winner, index) => {
    probabilities[winner] = entries[index]! / sum
  })
  return probabilities
}
