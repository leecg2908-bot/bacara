import type { Round, ShoeStats } from './types.ts'

const RECENT_ROUNDS = 6

/** 횟수만 센다. 퍼센트나 다음 결과를 짐작하게 하는 값은 만들지 않는다. */
export function buildShoeStats(rounds: readonly Round[]): ShoeStats {
  const count = (matches: (round: Round) => boolean) => rounds.filter(matches).length
  return {
    roundCount: rounds.length,
    bankerCount: count((round) => round.winner === 'banker'),
    playerCount: count((round) => round.winner === 'player'),
    tieCount: count((round) => round.winner === 'tie'),
    bankerPairCount: count((round) => round.bankerPair),
    playerPairCount: count((round) => round.playerPair),
    recentRounds: rounds.slice(-RECENT_ROUNDS),
  }
}
