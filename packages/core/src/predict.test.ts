import { describe, expect, it } from 'vitest'
import {
  buildTransitions,
  currentStreak,
  normalizeProbabilities,
  predictProbabilities,
  PRIOR_STRENGTH,
  THEORETICAL_PROBABILITY,
  winnerSequence,
} from './predict.ts'
import type { Winner } from './types.ts'

const rounds = (...winners: Winner[]) => winners.map((winner) => ({ winner }))

describe('winnerSequence', () => {
  it('판 배열에서 승자만 뽑는다', () => {
    expect(winnerSequence(rounds('banker', 'tie', 'player'))).toEqual(['banker', 'tie', 'player'])
  })

  it('빈 배열은 빈 시퀀스다', () => {
    expect(winnerSequence([])).toEqual([])
  })
})

describe('buildTransitions', () => {
  it('직전 결과에서 다음 결과로의 횟수를 센다', () => {
    const transitions = buildTransitions(['banker', 'banker', 'player', 'banker'])
    expect(transitions.banker).toEqual({ banker: 1, player: 1, tie: 0 })
    expect(transitions.player).toEqual({ banker: 1, player: 0, tie: 0 })
    expect(transitions.tie).toEqual({ banker: 0, player: 0, tie: 0 })
  })

  it('한 판이면 전이가 없다', () => {
    const transitions = buildTransitions(['tie'])
    expect(transitions.tie).toEqual({ banker: 0, player: 0, tie: 0 })
  })
})

describe('currentStreak', () => {
  it('타이를 건너뛰고 최근 연승을 센다', () => {
    expect(currentStreak(['player', 'banker', 'banker', 'tie', 'banker'])).toEqual({ winner: 'banker', length: 3 })
  })

  it('연승이 끊기면 마지막 결과만 센다', () => {
    expect(currentStreak(['banker', 'player'])).toEqual({ winner: 'player', length: 1 })
  })

  it('타이만 있거나 비어 있으면 null이다', () => {
    expect(currentStreak(['tie', 'tie'])).toBeNull()
    expect(currentStreak([])).toBeNull()
  })
})

describe('predictProbabilities', () => {
  it('확률의 합은 항상 1이다', () => {
    for (const winners of [[], ['banker'], ['banker', 'player', 'tie', 'banker', 'banker']] as const) {
      const { probabilities } = predictProbabilities(rounds(...winners))
      expect(probabilities.banker + probabilities.player + probabilities.tie).toBeCloseTo(1, 10)
    }
  })

  it('기록이 없으면 이론 확률에 붙어 있다', () => {
    const { probabilities, sampleRounds, observedWeight } = predictProbabilities([])
    expect(sampleRounds).toBe(0)
    expect(observedWeight).toBe(0)
    for (const winner of ['banker', 'player', 'tie'] as const) {
      expect(Math.abs(probabilities[winner] - THEORETICAL_PROBABILITY[winner])).toBeLessThan(0.02)
    }
  })

  it('표본이 적으면 이론값에 가깝다', () => {
    const { probabilities } = predictProbabilities(rounds('banker'))
    expect(Math.abs(probabilities.banker - THEORETICAL_PROBABILITY.banker)).toBeLessThan(0.02)
  })

  it('관측이 사전 강도를 넘어서면 관측 빈도 쪽으로 기운다', () => {
    const winners = Array<Winner>(PRIOR_STRENGTH * 4).fill('banker')
    const { probabilities, observedWeight } = predictProbabilities(rounds(...winners))
    expect(observedWeight).toBeGreaterThan(0.75)
    expect(probabilities.banker).toBeGreaterThan(0.6)
  })

  it('직전 결과에서 나온 다음 결과를 반영한다', () => {
    // banker 다음에는 player만 나온 흐름
    const winners: Winner[] = ['banker', 'player', 'banker', 'player', 'banker', 'player', 'banker']
    const { probabilities } = predictProbabilities(rounds(...winners))
    expect(probabilities.player).toBeGreaterThan(probabilities.banker)
  })
})

describe('normalizeProbabilities', () => {
  it('합이 1이 아니어도 고른다', () => {
    expect(normalizeProbabilities({ banker: 4, player: 4, tie: 2 })).toEqual({ banker: 0.4, player: 0.4, tie: 0.2 })
  })

  it('모양이 다르면 null이다', () => {
    expect(normalizeProbabilities(null)).toBeNull()
    expect(normalizeProbabilities({ banker: 0.5, player: 0.5 })).toBeNull()
    expect(normalizeProbabilities({ banker: -1, player: 1, tie: 1 })).toBeNull()
    expect(normalizeProbabilities({ banker: 0, player: 0, tie: 0 })).toBeNull()
    expect(normalizeProbabilities('banker')).toBeNull()
  })
})
