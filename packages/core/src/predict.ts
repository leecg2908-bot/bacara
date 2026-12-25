// 다음 판의 뱅커/플레이어/타이 확률 (설계 docs/planning/09-prediction-design.md).
// 기록된 카드로 슈의 남은 구성을 추적하고 드로잉 룰 전수 열거로 정확한 조건부 확률을 계산한다.
// 승부 예측이 아니다. 기본값에서 ±1%p 안쪽으로만 움직이며 베팅을 권하지 않는다.
import { exactOdds, type Probability } from './exactOdds.ts'
import { createShoeState, isValidObservation, observeCards, totalCards } from './shoeState.ts'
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
  /** exact: 관측 카드로 계산. theoretical: 관측 카드가 없어 이론값 */
  basis: 'exact' | 'theoretical'
  /** 카드가 기록되어 계산에 쓴 판 수 */
  observedRounds: number
  observedCards: number
  remainingCards: number
}

/**
 * 카드가 달린 판만 슈에서 차감한다. 카드 없는 판은 교환가능성 때문에 건너뛰어도 수학적으로 정확하다.
 * 재고를 넘는 판(다른 슈가 섞인 기록 등)은 무시한다.
 */
export function predictNextProbabilities(rounds: readonly Pick<Round, 'cards'>[], decks = 8): Prediction {
  let state = createShoeState(decks)
  let observedRounds = 0
  let observedCards = 0
  for (const round of rounds) {
    const cards = round.cards
    if (cards === undefined || !isValidObservation(state, cards)) continue
    state = observeCards(state, cards)
    observedRounds += 1
    observedCards += cards.length
  }
  const remainingCards = totalCards(state)
  if (observedCards === 0 || remainingCards < 6) {
    return { probabilities: { ...THEORETICAL_PROBABILITY }, basis: 'theoretical', observedRounds, observedCards, remainingCards }
  }
  return { probabilities: exactOdds(state.counts), basis: 'exact', observedRounds, observedCards, remainingCards }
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
