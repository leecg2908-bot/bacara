// 다음 판의 뱅커/플레이어/타이 확률 추정 (설계 docs/planning/09-prediction-design.md).
// 바카라의 각 판은 독립 시행이다. 이 값은 추정치일 뿐이며 베팅을 권하지 않는다.
import type { MainWinner, Round, Winner } from './types.ts'

export interface Probability {
  banker: number
  player: number
  tie: number
}

/** 8덱 바카라 규칙이 정하는 이론 확률. 유일하게 근거 있는 사전값이다. */
export const THEORETICAL_PROBABILITY: Probability = {
  banker: 0.458597,
  player: 0.446247,
  tie: 0.095156,
}

const OUTCOMES = ['banker', 'player', 'tie'] as const satisfies readonly Winner[]

/** 표본이 이만큼 모이기 전에는 이론값에 붙어 있는다. 한 슈(약 80판)의 절반 남짓. */
export const PRIOR_STRENGTH = 48

export interface Prediction {
  probabilities: Probability
  /** 계산에 쓴 판 수 */
  sampleRounds: number
  /** 관측 빈도가 확률에 반영된 비율 0~1. 작을수록 이론값에 가깝다 */
  observedWeight: number
}

/** 판 배열에서 승자만 뽑은 시퀀스. 서버 API와 구글 모델 프롬프트도 이 형식을 쓴다. */
export function winnerSequence(rounds: readonly Pick<Round, 'winner'>[]): Winner[] {
  return rounds.map((round) => round.winner)
}

/** 3×3 전이 행렬. transitions[직전 결과][다음 결과] = 횟수. */
export function buildTransitions(sequence: readonly Winner[]): Record<Winner, Record<Winner, number>> {
  const transitions = Object.fromEntries(OUTCOMES.map((from) => [from, Object.fromEntries(OUTCOMES.map((to) => [to, 0]))])) as Record<
    Winner,
    Record<Winner, number>
  >
  for (let index = 1; index < sequence.length; index += 1) {
    const from = sequence[index - 1]!
    const to = sequence[index]!
    transitions[from][to] += 1
  }
  return transitions
}

/** 타이를 건너뛰고 이어진 최근 연승. 없으면 null. */
export function currentStreak(sequence: readonly Winner[]): { winner: MainWinner; length: number } | null {
  const decided = sequence.filter((winner): winner is MainWinner => winner !== 'tie')
  const last = decided.at(-1)
  if (last === undefined) return null
  let length = 0
  for (let index = decided.length - 1; index >= 0 && decided[index] === last; index -= 1) length += 1
  return { winner: last, length }
}

/**
 * 다음 판의 확률 추정. 이론 확률을 사전값으로 두고, 마지막 결과에서의 전이 빈도를 라플라스 스무딩으로 얹는다.
 * 마지막 결과에서 관측이 하나도 없으면 전체 빈도를 대신 쓴다.
 */
export function predictProbabilities(rounds: readonly Pick<Round, 'winner'>[]): Prediction {
  const sequence = winnerSequence(rounds)
  const totals = Object.fromEntries(OUTCOMES.map((winner) => [winner, 0])) as Record<Winner, number>
  for (const winner of sequence) totals[winner] += 1

  const transitions = buildTransitions(sequence)
  const last = sequence.at(-1)
  const fromCounts = last === undefined ? undefined : transitions[last]
  const fromTotal = fromCounts === undefined ? 0 : OUTCOMES.reduce((sum, winner) => sum + fromCounts[winner], 0)
  // 직전 결과의 전이가 없으면(시작 판, 또는 그 결과가 처음) 전체 빈도로 대신한다.
  const counts = fromTotal > 0 && fromCounts !== undefined ? fromCounts : totals
  const countTotal = fromTotal > 0 ? fromTotal : sequence.length

  const prior = PRIOR_STRENGTH
  const probabilities: Probability = { banker: 0, player: 0, tie: 0 }
  for (const winner of OUTCOMES) {
    probabilities[winner] = (THEORETICAL_PROBABILITY[winner] * prior + counts[winner] + 1) / (prior + countTotal + OUTCOMES.length)
  }
  const weight = countTotal / (prior + countTotal)
  return { probabilities, sampleRounds: sequence.length, observedWeight: weight }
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
