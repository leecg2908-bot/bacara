// 처음 연결할 때 화면의 판과 현재 슈가 이어지는지 정한다. 기록은 바꾸지 않는다.
import type { Round, Winner } from '@scoreboard/core'
import { checkCandidates, firstCandidates } from './crossCheck.ts'
import { MAX_AHEAD, extend } from './reconcile.ts'
import type { BoardSnapshot, ReadProblem, ScreenProfile } from './types.ts'

export interface Connection {
  /** 화면에 맞는 판 순서 전체. 둘 이상이면 사용자가 고른다. */
  candidates: Winner[][]
  /** 후보가 있을 때만 정한다. */
  relation?: 'continues' | 'differs'
  problem?: ReadProblem
}

/** 화면의 판 순서가 내 기록에 이어지는지. 아직 화면에 나오지 않은 판을 몇 판 먼저 적었어도 이어진다. */
export const continuesLedger = (candidate: readonly Winner[], mine: readonly Winner[]): boolean =>
  startsWith(candidate, mine) || (mine.length - candidate.length <= MAX_AHEAD && startsWith(mine, candidate))

const startsWith = (whole: readonly Winner[], part: readonly Winner[]) => part.every((winner, index) => whole[index] === winner)

export function connectScreen(screen: BoardSnapshot, ledger: readonly Round[], profile: ScreenProfile): Connection {
  const mine = ledger.map((round) => round.winner)
  const { counts } = screen
  if (!counts && profile.parts.counts) return { candidates: [], problem: 'unreadable' }

  // 내 기록에 이어지면 그림에서 순서를 복원하지 않는다. 열이 밀렸거나 타이가 많은 화면도 이어 갈 수 있다.
  if (mine.length > 0) {
    const { candidates } = checkCandidates(extend(mine, counts && counts.total - mine.length), screen, profile)
    if (candidates.length > 0) return { candidates, relation: 'continues' }
  }

  const first = firstCandidates(screen, profile)
  // 집계는 읽었으므로 여기서 막히면 잘못 읽은 칸이 있는 것이다.
  if (!first.ok) return { candidates: [], problem: first.reason === 'unreadable' ? 'no-match' : first.reason }
  if (first.candidates.length === 0) return { candidates: [], problem: 'no-match' }
  const joined = first.candidates.filter((candidate) => continuesLedger(candidate, mine))
  return joined.length > 0 ? { candidates: joined, relation: 'continues' } : { candidates: first.candidates, relation: 'differs' }
}
