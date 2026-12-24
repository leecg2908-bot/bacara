// 안정화와 대조 (TRD 6.3). 그림을 거꾸로 풀지 않고, 기록 뒤에 0~3판을 붙인 후보를 그려 화면과 비교한다.
import { buildBigRoad } from '@scoreboard/core'
import type { Round, Winner } from '@scoreboard/core'
import { checkCandidates, firstCandidates, visibleCells } from './crossCheck.ts'
import type { BoardCounts, BoardDiff, BoardSnapshot, HoldReason, ScreenProfile } from './types.ts'

export type ScreenRound = Pick<Round, 'winner' | 'playerPair' | 'bankerPair'>

export interface HoldAction {
  type: 'hold'
  reason: HoldReason
  /** 화면에 맞는 판 순서 전체. 화면에서 순서를 정하지 못하면 비어 있다. */
  candidates: Winner[][]
  diff: BoardDiff[]
  /** 마지막 판이 화면에 나온 적 없는 직접 입력이다. */
  isLastTyped?: boolean
}

export type ReconcileAction =
  /** 기록과 화면이 같음 */
  | { type: 'keep' }
  /** 아직 정하지 못했거나 가려져서 기다림. isLate는 어긋난 것이 아니라 화면이 기록을 뒤따라오는 중이라는 뜻이다. */
  | { type: 'wait'; isLate?: true }
  | { type: 'append'; rounds: ScreenRound[] }
  /** since는 화면이 비기 시작한 때 */
  | { type: 'new-shoe'; since: number }
  | HoldAction

export interface Reconciler {
  next(screen: BoardSnapshot, ledger: readonly Round[], at: number): ReconcileAction
  /** 기록을 화면에 맞춘 직후에 부른다. 이 판들이 나중에 기록에서 빠지면 사용자가 지운 것으로 본다. */
  agree(ledger: readonly Round[]): void
  /** 사용자가 다른 슈로 바꿨을 때. 화면에는 한동안 앞 슈가 남아 있거나 아무것도 없다. */
  leave(): void
  /** 사용자가 확인을 끝냈거나 영역을 바꿨을 때. 장면을 처음부터 다시 센다. */
  reset(): void
}

/** 신뢰도가 이보다 낮으면 가려졌거나 어두워진 화면이다. */
export const MIN_CONFIDENCE = 0.6
const STABLE_FRAMES = 3
const HOLD_AFTER_MS = 5000
/** 실제 영상에서 값이 흔들린 구간은 길어도 4초였다. 헛되이 묻지 않게 넉넉히 기다린다. */
const SHAKY_AFTER_MS = 10_000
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

/**
 * 판 순서에 화면의 페어 점을 붙인다. 여러 장이면 절반 넘게 보인 것만 인정한다.
 * 타이는 다른 판과 칸을 함께 써서, 그 칸의 점이 어느 판의 페어인지 알 수 없다. 두 판 모두 비워 둔다.
 */
export function screenRounds(winners: readonly Winner[], frames: readonly BoardSnapshot[], columns: number): ScreenRound[] {
  const places = roundCells(winners, columns)
  const keyOf = (place: { col: number; row: number }) => `${place.col}:${place.row}`
  const shared = new Set(places.flatMap((place, index) => (place && winners[index] === 'tie' ? [keyOf(place)] : [])))
  return winners.map((winner, index) => {
    const place = places[index]
    if (!place || shared.has(keyOf(place))) return { winner, playerPair: false, bankerPair: false }
    const seen = frames.flatMap((frame) => frame.cells.filter((cell) => cell.col === place.col && cell.row === place.row))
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

const winnersOf = (ledger: readonly Round[]) => ledger.map((round) => round.winner)

export function createReconciler(profile: ScreenProfile): Reconciler {
  let recent: BoardSnapshot[] = []
  let signature = ''
  let troubleSince: number | null = null
  let emptySince: number | null = null
  /** 화면의 판이 더 많은데 세 장이 이어지지 않는 동안. candidates는 그 사이에 마지막으로 정할 수 있었던 순서 */
  let shaky: { since: number; candidates: Winner[][] } | null = null
  let lastAt = 0
  /** 화면에 나온 것을 확인한 기록. 여기 있다가 기록에서 빠진 판은 사용자가 지운 것이다. */
  let seen: readonly Round[] = []
  /** 방금 자동으로 추가한 뒤의 순서. 다음 화면으로 다시 확인할 차례 */
  let added: readonly Winner[] | null = null
  /** 마지막으로 또렷하게 읽은 화면 */
  let settled = ''
  /** 사용자가 슈를 바꿨을 때의 화면. 화면에 다른 판이 나올 때까지 기억한다. */
  let left: string | null = null
  /** 기록이 따라가지 못한 동안 화면의 집계가 지나온 값. 판 수마다 하나씩 */
  const passed = new Map<number, BoardCounts>()

  /** 사용자가 화면보다 먼저 입력한 판 */
  const isTyped = (round: Round) => round.source === 'manual' && !seen.some(({ id }) => id === round.id)

  function hold(reason: HoldReason, candidates: Winner[][], ledger: readonly Round[]): HoldAction {
    const diffs = candidates.map((candidate) => diffRounds(screenRounds(candidate, recent, profile.columns), ledger))
    // 후보가 여럿이면 기록과 가장 비슷한 것을 먼저 보여 준다.
    const order = candidates.map((_, index) => index).sort((a, b) => (diffs[a]?.length ?? 0) - (diffs[b]?.length ?? 0))
    return {
      type: 'hold',
      reason,
      candidates: order.map((index) => candidates[index] ?? []),
      diff: diffs[order[0] ?? 0] ?? [],
      ...(ledger.slice(-1).some(isTyped) && { isLastTyped: true }),
    }
  }

  /** 화면만 보고 정한 순서. 밀렸거나 읽지 못하면 비어 있다. */
  function fromScreen(screen: BoardSnapshot): Winner[][] {
    const first = firstCandidates(screen, profile)
    return first.ok ? first.candidates : []
  }

  /** 기록에 넣을 판의 순서가 그동안 본 집계와 같은지. 그림이 잘못 읽혀도 판이 하나씩 늘어난 것은 집계로 안다. */
  function followsCounts(candidate: readonly Winner[], from: number): boolean {
    return [...passed].every(([total, counts]) => {
      if (total <= from || total > candidate.length) return true
      const count = (winner: Winner) => candidate.slice(0, total).filter((one) => one === winner).length
      return count('banker') === counts.banker && count('player') === counts.player && count('tie') === counts.tie
    })
  }

  /** 지나온 집계에서 판이 늘어 지금 집계가 될 수 있는지. 아니면 그동안 다른 테이블을 보았거나 잘못 읽은 것이다. */
  const grewTo = (counts: BoardCounts) => [...passed].every(([total, one]) => total <= counts.total && WINNERS.every((winner) => one[winner] <= counts[winner]))

  /** 화면이 지우기 전의 기록과 이어지는지. 남은 기록에서는 순서가 다르게 나와도 그림이 같을 수 있어 그림으로 비교한다. */
  function showsSeen(screen: BoardSnapshot, total: number): boolean {
    const all = winnersOf(seen)
    const options = total < all.length ? [all.slice(0, total)] : extend(all, total - all.length)
    return checkCandidates(options, screen, profile).candidates.length > 0
  }

  return {
    agree(ledger) {
      seen = ledger
    },

    leave() {
      this.reset()
      left = settled
    },

    reset() {
      recent = []
      signature = ''
      troubleSince = null
      emptySince = null
      shaky = null
      added = null
      passed.clear()
    },

    next(screen, ledger, at) {
      const elapsed = at - lastAt
      lastAt = at
      const now = signatureOf(screen)
      recent = now === signature ? [...recent, screen].slice(-STABLE_FRAMES) : [screen]
      signature = now
      const { counts } = screen
      const isClear = screen.minConfidence >= MIN_CONFIDENCE && (counts !== null || !profile.parts.counts)
      const isEmpty = isClear && screen.cells.length === 0 && counts?.total === 0
      emptySince = isEmpty ? (emptySince ?? at) : null
      if (isClear && counts && recent.length >= STABLE_FRAMES && !grewTo(counts)) passed.clear()

      const winners = winnersOf(ledger)
      const gap = counts ? counts.total - ledger.length : null
      const extended = isClear ? extend(winners, gap).filter((candidate) => followsCounts(candidate, ledger.length)) : []
      const { candidates } = checkCandidates(extended, screen, profile)
      const ids = new Set(ledger.map((round) => round.id))
      const hasRemoved = seen.some((round) => !ids.has(round.id))
      // 한 장이라도 기록과 이어지면 기록에 있는 판은 화면에 나온 것이다.
      if (candidates.length > 0 && !hasRemoved) seen = ledger

      if (recent.length < STABLE_FRAMES) {
        // 표시가 계속 깜빡이면 세 장이 이어지지 않아 판이 빠져도 모르고 지나간다.
        if (gap === null) {
          // 가려진 시간은 넣지 않고 보인 시간만 모은다.
          if (shaky) shaky.since += elapsed
          return { type: 'wait' }
        }
        if (gap <= 0) {
          shaky = null
          return { type: 'wait' }
        }
        shaky ??= { since: at, candidates }
        if (candidates.length > 0) shaky.candidates = candidates
        if (at - shaky.since < SHAKY_AFTER_MS) return { type: 'wait' }
        return hold(shaky.candidates.length > 0 ? 'mismatch' : 'low-confidence', shaky.candidates, ledger)
      }
      shaky = null

      const seenIds = new Set(seen.map((round) => round.id))
      const isFresh = ledger.length <= MAX_AHEAD && ledger.every(isTyped)

      // 집계가 있어야 할 화면에서 못 읽었으면 메뉴나 결과 창에 가려진 것으로 본다.
      // 가려진 시간은 문제가 이어진 시간에 넣지 않는다.
      if (!counts && profile.parts.counts) {
        troubleSince = null
        return { type: 'wait' }
      }
      if (screen.minConfidence < MIN_CONFIDENCE) {
        if (!counts || counts.total <= ledger.length || (left !== null && isFresh)) {
          troubleSince = null
          return { type: 'wait' }
        }
        troubleSince ??= at
        return at - troubleSince >= HOLD_AFTER_MS ? hold('low-confidence', fromScreen(screen), ledger) : { type: 'wait' }
      }
      settled = now
      // 내 기록에 판을 더해 나올 수 없는 집계는 나중에 견줄 값이 못 된다.
      if (counts && counts.total > ledger.length && WINNERS.every((winner) => winners.filter((one) => one === winner).length <= counts[winner])) passed.set(counts.total, counts)

      // 사용자가 슈를 바꾼 뒤 화면이 그대로면 앞 슈가 남아 있는 것이다. 되돌리거나 다시 연 슈는 빈 화면을 보고 닫지 않는다.
      const isStale = left !== null && (isEmpty ? ledger.length > 0 : now === left && isFresh)
      if (isStale || (isEmpty && ledger.length > 0 && isFresh)) {
        troubleSince = null
        return { type: 'wait', isLate: true }
      }
      if (!isEmpty) left = null
      // 마지막 판이 화면에 나온 적 없는 직접 입력이면 앞 슈의 판인지 새 슈의 판인지 알 수 없어 닫지 않고 묻는다.
      if (isEmpty && ledger.some((round) => seenIds.has(round.id)) && !ledger.slice(-1).some(isTyped)) {
        const since = emptySince ?? at
        return at - since >= NEW_SHOE_AFTER_MS ? { type: 'new-shoe', since } : { type: 'wait' }
      }

      if (candidates.length > 1) return hold('ambiguous', candidates, ledger)
      const [only] = candidates
      const missed = only ? only.length - ledger.length : 0
      // 지운 판이 화면에 그대로 있으면 다시 넣지 않고 묻는다. 기록과 화면이 모두 새 슈로 바뀌었으면 앞 슈의 판은 잊는다.
      const isNewShoe = only !== undefined && only.length < seen.length && !ledger.some((round) => seenIds.has(round.id))
      const isRemoved = only !== undefined && missed > 0 && hasRemoved && !isNewShoe && showsSeen(screen, only.length)
      if (only && !isRemoved) {
        troubleSince = null
        left = null
        added = null
        passed.clear()
        if (missed === 0) {
          seen = ledger
          return { type: 'keep' }
        }
        added = only
        const rounds = screenRounds(only, recent, profile.columns).slice(-missed)
        // 추가한 뒤에는 새로 세 장을 읽어 다시 확인한다.
        recent = []
        signature = ''
        return { type: 'append', rounds }
      }

      if (gap !== null && gap > MAX_MISSED) return hold('gap-too-large', fromScreen(screen), ledger)
      // 사용자가 먼저 입력했으면 화면이 따라올 때까지 기다린다. 화면에 있던 판이 사라졌으면 잘못 읽은 것이다.
      if (gap !== null && gap < 0 && gap >= -MAX_AHEAD && ledger.slice(gap).every(isTyped)) {
        if (checkCandidates([winners.slice(0, gap)], screen, profile).candidates.length > 0) {
          troubleSince = null
          return { type: 'wait', isLate: true }
        }
      }
      const request = hold('mismatch', only ? [only] : fromScreen(screen), ledger)
      if (isRemoved) return request
      troubleSince ??= at
      // 방금 추가한 판의 승패가 어긋나면 기다리지 않는다. 중국점만 다르면 다시 그려지는 중일 수 있어 기다린다.
      const isMisread = added?.join() === winners.join() && request.diff.length > 0
      return isMisread || at - troubleSince >= HOLD_AFTER_MS ? request : { type: 'wait' }
    },
  }
}
