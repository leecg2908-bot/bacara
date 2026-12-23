// 안정화와 대조 (TRD 6.3). 그림을 거꾸로 풀지 않고, 기록 뒤에 0~3판을 붙인 후보를 그려 화면과 비교한다.
import { buildBigRoad } from '@scoreboard/core'
import type { Round, Winner } from '@scoreboard/core'
import { checkCandidates, firstCandidates, visibleCells } from './crossCheck.ts'
import type { BoardDiff, BoardSnapshot, HoldReason, ScreenProfile } from './types.ts'

export type ScreenRound = Pick<Round, 'winner' | 'playerPair' | 'bankerPair'>

export interface HoldAction {
  type: 'hold'
  reason: HoldReason
  /** 화면에 맞는 판 순서 전체. 화면에서 순서를 정하지 못하면 비어 있다. */
  candidates: Winner[][]
  diff: BoardDiff[]
}

export type ReconcileAction =
  /** 기록과 화면이 같음 */
  | { type: 'keep' }
  /** 아직 정하지 못했거나 가려져서 기다림 */
  | { type: 'wait' }
  | { type: 'append'; rounds: ScreenRound[] }
  | { type: 'new-shoe' }
  | HoldAction

export interface Reconciler {
  next(screen: BoardSnapshot, ledger: readonly Round[], at: number): ReconcileAction
  /** 사용자가 확인을 끝냈거나 영역을 바꿨을 때 */
  reset(): void
}

/** 신뢰도가 이보다 낮으면 가려졌거나 어두워진 화면이다. */
export const MIN_CONFIDENCE = 0.6
const STABLE_FRAMES = 3
const HOLD_AFTER_MS = 5000
const NEW_SHOE_AFTER_MS = 5000
const MAX_MISSED = 3
/** 사용자가 화면보다 먼저 입력할 수 있는 판 수 */
export const MAX_AHEAD = 2

const WINNERS: readonly Winner[] = ['banker', 'player', 'tie']
/** 0~3판을 붙이는 40가지 */
const EXTENSIONS: ReadonlyArray<readonly Winner[]> = Array.from({ length: MAX_MISSED }).reduce<Winner[][]>(
  (all) => [...all, ...all.filter((one) => one.length === (all.at(-1)?.length ?? 0)).flatMap((one) => WINNERS.map((winner) => [...one, winner]))],
  [[]],
)

/** 기록 뒤에 0~3판을 붙인 순서. 화면의 판 수를 알면 모자란 만큼 붙인 것만 만든다. */
export const extend = (winners: readonly Winner[], missed: number | null): Winner[][] =>
  EXTENSIONS.filter((extension) => missed === null || extension.length === missed).map((extension) => [...winners, ...extension])

/** 기록을 정하는 대로와 집계만 본다. 페어, 중국점, 問路가 한 장씩 다르게 읽혀도 안정화가 풀리지 않는다. */
export const signatureOf = ({ cells, counts }: BoardSnapshot) => JSON.stringify([cells.map((cell) => [cell.col, cell.row, cell.winner, cell.tieMark]), counts])

/** 판마다 화면의 대로에서 표시된 칸. 타이는 표시가 붙은 칸이고, 왼쪽으로 밀려 보이지 않으면 null이다. */
export function roundCells(winners: readonly Winner[], columns: number): Array<{ col: number; row: number } | null> {
  const places = winners.map((): { col: number; row: number } | null => null)
  const rounds = winners.map((winner, index) => ({ id: String(index), winner, playerPair: false, bankerPair: false }))
  for (const { col, row, roundIds } of visibleCells(buildBigRoad(rounds), columns).cells) {
    for (const id of roundIds) places[Number(id)] = { col, row }
  }
  return places
}

/** 판 순서에 화면의 페어 점을 붙인다. 여러 장이면 절반 넘게 보인 것만 인정한다. 타이 판의 페어는 화면에 나오지 않을 수 있어 비워 둔다. */
export function screenRounds(winners: readonly Winner[], frames: readonly BoardSnapshot[], columns: number): ScreenRound[] {
  const places = roundCells(winners, columns)
  return winners.map((winner, index) => {
    const place = winner === 'tie' ? null : places[index]
    const seen = place ? frames.flatMap((frame) => frame.cells.filter((cell) => cell.col === place.col && cell.row === place.row)) : []
    const most = (pair: 'playerPair' | 'bankerPair') => seen.filter((cell) => cell[pair]).length * 2 > frames.length
    return { winner, playerPair: most('playerPair'), bankerPair: most('bankerPair') }
  })
}

/** 승패가 다르거나 한쪽에만 있는 판. 페어는 화면에 없을 수 있어 비교하지 않는다. */
export function diffRounds(onScreen: readonly ScreenRound[], ledger: readonly Round[]): BoardDiff[] {
  return Array.from({ length: Math.max(onScreen.length, ledger.length) }, (_, index) => ({
    index,
    onScreen: onScreen[index] ?? null,
    inLedger: ledger[index] ?? null,
  })).filter(({ onScreen: seen, inLedger }) => seen?.winner !== inLedger?.winner)
}

export function createReconciler(profile: ScreenProfile): Reconciler {
  let recent: BoardSnapshot[] = []
  let signature = ''
  let troubleSince: number | null = null
  let emptySince: number | null = null
  /** 마지막으로 화면과 기록이 같았던 판 수. 사용자가 되돌린 판을 알아내는 데 쓴다. */
  let agreed = 0
  /** 방금 자동으로 추가해서 다음 화면으로 다시 확인할 차례 */
  let rechecking = false

  function hold(reason: HoldReason, candidates: Winner[][], ledger: readonly Round[]): HoldAction {
    const diffs = candidates.map((candidate) => diffRounds(screenRounds(candidate, recent, profile.columns), ledger))
    // 후보가 여럿이면 기록과 가장 비슷한 것을 먼저 보여 준다.
    const order = candidates.map((_, index) => index).sort((a, b) => (diffs[a]?.length ?? 0) - (diffs[b]?.length ?? 0))
    return { type: 'hold', reason, candidates: order.map((index) => candidates[index] ?? []), diff: diffs[order[0] ?? 0] ?? [] }
  }

  /** 화면만 보고 정한 순서. 밀렸거나 읽지 못하면 비어 있다. */
  function fromScreen(screen: BoardSnapshot): Winner[][] {
    const first = firstCandidates(screen, profile)
    return first.ok ? first.candidates : []
  }

  return {
    reset() {
      recent = []
      signature = ''
      troubleSince = null
      emptySince = null
      agreed = 0
      rechecking = false
    },

    next(screen, ledger, at) {
      const now = signatureOf(screen)
      recent = now === signature ? [...recent, screen].slice(-STABLE_FRAMES) : [screen]
      signature = now
      const { counts } = screen
      const isEmpty = screen.cells.length === 0 && counts?.total === 0 && screen.minConfidence >= MIN_CONFIDENCE
      if (!isEmpty) emptySince = null
      if (recent.length < STABLE_FRAMES) {
        if (isEmpty) emptySince ??= at
        return { type: 'wait' }
      }

      // 집계가 있어야 할 화면에서 못 읽었으면 메뉴나 결과 창에 가려진 것으로 본다.
      // 가려진 시간은 문제가 이어진 시간에 넣지 않는다.
      if (!counts && profile.parts.counts) {
        troubleSince = null
        return { type: 'wait' }
      }
      if (screen.minConfidence < MIN_CONFIDENCE) {
        if (!counts || counts.total <= ledger.length) {
          troubleSince = null
          return { type: 'wait' }
        }
        troubleSince ??= at
        return at - troubleSince >= HOLD_AFTER_MS ? hold('low-confidence', fromScreen(screen), ledger) : { type: 'wait' }
      }

      if (isEmpty && ledger.length > 0) {
        emptySince ??= at
        return at - emptySince >= NEW_SHOE_AFTER_MS ? { type: 'new-shoe' } : { type: 'wait' }
      }

      const winners = ledger.map((round) => round.winner)
      const gap = counts ? counts.total - ledger.length : null
      const { candidates } = checkCandidates(extend(winners, gap), screen, profile)
      const [only] = candidates

      if (candidates.length > 1) return hold('ambiguous', candidates, ledger)
      if (only) {
        const missed = only.length - ledger.length
        if (missed > 0 && only.length <= agreed) return hold('mismatch', [only], ledger)
        troubleSince = null
        agreed = only.length
        rechecking = missed > 0
        if (missed === 0) return { type: 'keep' }
        const rounds = screenRounds(only, recent, profile.columns).slice(-missed)
        // 추가한 뒤에는 새로 세 장을 읽어 다시 확인한다.
        recent = []
        signature = ''
        return { type: 'append', rounds }
      }

      if (gap !== null && gap > MAX_MISSED) return hold('gap-too-large', fromScreen(screen), ledger)
      if (gap !== null && gap < 0 && gap >= -MAX_AHEAD) {
        const isPrefix = checkCandidates([winners.slice(0, gap)], screen, profile).candidates.length > 0
        // 사용자가 먼저 입력했으면 화면이 따라올 때까지 기다린다. 자동으로 넣은 판이 사라졌으면 잘못 읽은 것이다.
        if (isPrefix && ledger.slice(gap).every((round) => round.source !== 'auto')) {
          troubleSince = null
          return { type: 'wait' }
        }
      }
      troubleSince ??= at
      const request = hold('mismatch', fromScreen(screen), ledger)
      // 방금 추가한 판의 승패가 어긋나면 기다리지 않는다. 중국점만 다르면 다시 그려지는 중일 수 있어 기다린다.
      return (rechecking && request.diff.length > 0) || at - troubleSince >= HOLD_AFTER_MS ? request : { type: 'wait' }
    },
  }
}
