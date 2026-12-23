import { expect, it } from 'vitest'
import { buildShoeStats } from './stats.ts'
import type { Round, Winner } from './types.ts'

const round = (id: string, winner: Winner, pairs: Partial<Round> = {}): Round => ({
  id,
  winner,
  playerPair: false,
  bankerPair: false,
  source: 'manual',
  recordedAt: 0,
  ...pairs,
})

it('빈 슈는 모두 0이다', () => {
  expect(buildShoeStats([])).toEqual({
    roundCount: 0,
    bankerCount: 0,
    playerCount: 0,
    tieCount: 0,
    bankerPairCount: 0,
    playerPairCount: 0,
    recentRounds: [],
  })
})

it('횟수와 페어를 센다. 한 판에 두 페어가 모두 나올 수 있다', () => {
  const rounds = [
    round('1', 'banker', { bankerPair: true }),
    round('2', 'player', { bankerPair: true, playerPair: true }),
    round('3', 'tie', { playerPair: true }),
    round('4', 'banker'),
  ]
  expect(buildShoeStats(rounds)).toMatchObject({
    roundCount: 4,
    bankerCount: 2,
    playerCount: 1,
    tieCount: 1,
    bankerPairCount: 2,
    playerPairCount: 2,
  })
})

it('최근 6판을 오래된 순서로 돌려주고 원본 배열을 바꾸지 않는다', () => {
  const rounds = Object.freeze(Array.from({ length: 8 }, (_, index) => round(String(index + 1), 'banker')))
  const { recentRounds } = buildShoeStats(rounds)
  expect(recentRounds.map(({ id }) => id)).toEqual(['3', '4', '5', '6', '7', '8'])
})
