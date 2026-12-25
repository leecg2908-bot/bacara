// 후보로 화면을 다시 그려 읽은 값과 비교한다. 그림을 거꾸로 풀지 않으므로 규칙은 core 한 곳에만 있다.
import { buildAskRoad, buildBigRoad, buildDerivedRoad } from '@scoreboard/core'
import type { DerivedRoadName, MainWinner, RoadInput, Winner } from '@scoreboard/core'
import { decodeBigRoad } from './decodeBigRoad.ts'
import type { BoardSnapshot, ScreenProfile } from './types.ts'

const DERIVED = { eye: 1, small: 2, cockroach: 3 } as const satisfies Record<DerivedRoadName, 1 | 2 | 3>
const DERIVED_NAMES = ['eye', 'small', 'cockroach'] as const
/** 사용자가 눈으로 비교해 고를 수 있는 후보 수 */
const MAX_CANDIDATES = 6

export type CheckStatus =
  /** 후보가 하나이고 집계나 중국점과도 같음 */
  | 'verified'
  /** 후보가 하나이지만 비교할 집계와 중국점이 없음 */
  | 'unchecked'
  | 'ambiguous'
  | 'none'

export interface CheckResult {
  status: CheckStatus
  candidates: Winner[][]
}

export type FirstResult = ({ ok: true } & CheckResult) | { ok: false; reason: 'scrolled' | 'unreadable' | 'too-many-ties' }

/** same: 같음, different: 다름, unknown: 읽지 못했거나 확인하지 못한 규칙이라 판단하지 않음 */
type Comparison = 'same' | 'different' | 'unknown'

/**
 * 중국점은 칸이 대로의 절반 크기라 한두 칸은 자주 잘못 읽힌다. 다른 칸이 이보다 많아야 틀린 후보로 본다.
 * 후보가 둘 이상 남으면 완전히 같은 것만 남겨 가려낸다.
 */
const DERIVED_TOLERANCE = 0.15

const toRounds = (winners: readonly Winner[]): RoadInput[] =>
  winners.map((winner, index) => ({ id: String(index), winner, playerPair: false, bankerPair: false }))

/** 열이 가득 차면 왼쪽부터 한 열씩 사라진다고 보고 보이는 칸만 남긴다. */
export function visibleCells<T extends { col: number }>(cells: readonly T[], columns: number): { cells: T[]; hidden: number } {
  const hidden = Math.max(0, ...cells.map((cell) => cell.col + 1 - columns))
  return { cells: cells.filter((cell) => cell.col >= hidden).map((cell) => ({ ...cell, col: cell.col - hidden })), hidden }
}

type Mark = { col: number; row: number; mark: string }

/** 서로 다른 칸의 수. 한쪽에만 있는 칸도 센다. */
function countDifferent(drawn: readonly Mark[], seen: readonly Mark[]): number {
  const marks = new Map(seen.map((cell) => [`${cell.col}:${cell.row}`, cell.mark]))
  const found = drawn.filter((cell) => marks.has(`${cell.col}:${cell.row}`))
  const wrongColor = found.filter((cell) => marks.get(`${cell.col}:${cell.row}`) !== cell.mark).length
  return wrongColor + (drawn.length - found.length) + (seen.length - found.length)
}

/** 후보가 기대하는 타이 칸에 표시가 없어도 초록 기운(faintTie)이 있으면 흐려진 타이로 보고 버리지 않는다. 그때는 확신(same)까지는 하지 않는다. */
function compareMain(rounds: readonly RoadInput[], screen: BoardSnapshot, profile: ScreenProfile): Comparison {
  // 첫 결과 전의 타이만 있는 화면은 고리가 없어 칸으로 읽히지 않는다. 집계로만 비교한다.
  if (rounds.length > 0 && rounds.every((round) => round.winner === 'tie')) return screen.cells.every((cell) => cell.winner === 'tie') ? 'same' : 'different'
  const drawn = buildBigRoad(rounds).map((cell) => ({ col: cell.col, row: cell.row, winner: cell.value, tie: cell.tieCount > 0 }))
  const seen = new Map(screen.cells.map((cell) => [`${cell.col}:${cell.row}`, cell]))
  let faded = false
  for (const cell of visibleCells(drawn, profile.columns).cells) {
    const match = seen.get(`${cell.col}:${cell.row}`)
    if (!match || match.winner !== cell.winner || (!cell.tie && match.tieMark)) return 'different'
    if (cell.tie && !match.tieMark) {
      if (!match.faintTie) return 'different'
      faded = true
    }
    seen.delete(`${cell.col}:${cell.row}`)
  }
  // 후보에 없는데 화면에만 있는 칸이 남으면 다르다.
  if (seen.size > 0) return 'different'
  return faded ? 'unknown' : 'same'
}

function compareCounts(rounds: readonly RoadInput[], { counts }: BoardSnapshot): Comparison {
  if (!counts) return 'unknown'
  const count = (winner: Winner) => rounds.filter((round) => round.winner === winner).length
  const same = counts.total === rounds.length && counts.banker === count('banker') && counts.player === count('player') && counts.tie === count('tie')
  return same ? 'same' : 'different'
}

/** tolerance는 다르게 읽혀도 넘어갈 칸의 비율 */
function compareDerived(rounds: readonly RoadInput[], { derived }: BoardSnapshot, profile: ScreenProfile, tolerance: number): Comparison {
  if (!derived) return 'unknown'
  const results = DERIVED_NAMES.map((name): Comparison => {
    const drawn = visibleCells(buildDerivedRoad(rounds, DERIVED[name]), profile.derivedColumns)
    const different = countDifferent(
      drawn.cells.map((cell) => ({ col: cell.col, row: cell.row, mark: cell.value })),
      derived[name].map((cell) => ({ col: cell.col, row: cell.row, mark: cell.color })),
    )
    // 밀리는 방식을 실제 화면에서 확인하지 못했으므로, 밀린 로드가 다르면 틀렸다고 단정하지 않는다.
    if (different === 0) return 'same'
    // 중국점이 아직 비는 슈 초반에도 빈칸 오탐 하나는 봐준다. 칸이 하나라도 있으면 올림이 이미 1 이상이라 그대로다.
    return drawn.hidden > 0 || different <= Math.ceil(Math.max(drawn.cells.length, 1) * tolerance) ? 'unknown' : 'different'
  })
  return results.includes('different') ? 'different' : results.includes('unknown') ? 'unknown' : 'same'
}

function compareAsk(rounds: readonly RoadInput[], { askRoad }: BoardSnapshot): Comparison {
  if (!askRoad) return 'unknown'
  const expected = buildAskRoad(rounds)
  const winners: readonly MainWinner[] = ['banker', 'player']
  return winners.every((winner) => DERIVED_NAMES.every((name) => askRoad[winner][name] === expected[winner][name])) ? 'same' : 'different'
}

/** 화면과 다르지 않은 후보만 남긴다. ignoreMain은 검산만으로 무엇을 잡아내는지 잴 때 쓴다. */
export function checkCandidates(
  candidates: ReadonlyArray<readonly Winner[]>,
  screen: BoardSnapshot,
  profile: ScreenProfile,
  { ignoreMain = false } = {},
): CheckResult {
  let checked = false
  const left = candidates.filter((candidate) => {
    const rounds = toRounds(candidate)
    // 틀린 후보는 대부분 집계에서 갈리므로 싼 비교부터 한다.
    const counts = compareCounts(rounds, screen)
    if (counts === 'different') return false
    if (!ignoreMain && compareMain(rounds, screen, profile) === 'different') return false
    const derived = compareDerived(rounds, screen, profile, DERIVED_TOLERANCE)
    if (derived === 'different') return false
    checked ||= counts === 'same' || derived === 'same'
    return true
  })
  const candidatesLeft = narrow(left, screen, profile)
  const status: CheckStatus = candidatesLeft.length === 0 ? 'none' : candidatesLeft.length > 1 ? 'ambiguous' : checked ? 'verified' : 'unchecked'
  return { status, candidates: candidatesLeft.map((candidate) => [...candidate]) }
}

/**
 * 둘 이상 남았을 때만 중국점과 問路가 화면과 완전히 같은 후보로 좁힌다. 그런 후보가 없으면
 * 잘못 읽은 것일 수 있으므로 좁히지 않는다. 후보가 하나일 때 問路의 오독이 기록을 막지 않게 한다.
 */
function narrow(candidates: ReadonlyArray<readonly Winner[]>, screen: BoardSnapshot, profile: ScreenProfile) {
  let left = candidates
  for (const compare of [
    (rounds: readonly RoadInput[]) => compareDerived(rounds, screen, profile, 0) !== 'different',
    (rounds: readonly RoadInput[]) => compareAsk(rounds, screen) !== 'different',
  ]) {
    if (left.length < 2) break
    const same = left.filter((candidate) => compare(toRounds(candidate)))
    if (same.length > 0) left = same
  }
  return left
}

/** 표시된 칸마다 한 번 이상, 초록 기운만 있는 칸(faint)은 없어도 되게, 모두 ties번이 되는 모든 배치. 자리 0은 첫 결과 앞이다. */
function placeTies(sequence: readonly MainWinner[], marked: readonly number[], faint: readonly number[], ties: number): Winner[][] | null {
  const spots = [...marked.map((index) => ({ index, least: 1 })), ...faint.map((index) => ({ index, least: 0 }))]
  const placements: Array<Map<number, number>> = []
  const spread = (at: number, left: number, counts: ReadonlyMap<number, number>): void => {
    const spot = spots[at]
    if (spot === undefined) {
      if (left === 0) placements.push(new Map(counts))
      return
    }
    // 남은 자리들이 받아야 하는 최소 타이 수. 마지막 자리는 남는 수를 다 받는다.
    const later = spots.slice(at + 1).reduce((sum, { least }) => sum + least, 0)
    for (let count = at === spots.length - 1 ? left : spot.least; count >= spot.least && count <= left - later; count += 1) {
      // 첫 결과 전의 타이도 첫 칸에 표시되므로 첫 칸의 타이는 앞뒤로 나뉠 수 있다.
      for (let before = 0; before <= (spot.index === 0 ? count : 0); before += 1) {
        if (placements.length > MAX_CANDIDATES) return
        spread(at + 1, left - count, new Map([...counts, ...(spot.index === 0 ? [[0, before] as const] : []), [spot.index + 1, count - before]]))
      }
    }
  }
  spread(0, ties, new Map())
  if (placements.length > MAX_CANDIDATES) return null
  return placements.map((placement) => {
    const tiesAt = (position: number) => Array.from({ length: placement.get(position) ?? 0 }, (): Winner => 'tie')
    return [...tiesAt(0), ...sequence.flatMap((winner, index): Winner[] => [winner, ...tiesAt(index + 1)])]
  })
}

type Spot = { index: number; col: number; row: number }
type Decoded =
  | { ok: true; readings: Array<{ sequence: MainWinner[]; marked: Spot[]; faint: Spot[] }> }
  | { ok: false; reason: 'scrolled' | 'unreadable' }

/** 대로에서 타이를 뺀 순서를 모두 구한다. marked는 타이 표시가 있는 칸, faint는 초록 기운만 있는 칸과 그 칸에 놓인 판의 위치다. */
export function decodeScreen({ cells, counts }: BoardSnapshot, { columns }: ScreenProfile): Decoded {
  const marks = cells.flatMap((cell) => (cell.winner === 'tie' ? [] : [{ col: cell.col, row: cell.row, winner: cell.winner }]))
  const decoded = decodeBigRoad(marks, { columns, mainCount: counts && counts.total - counts.tie })
  if (!decoded.ok) return decoded
  const tieCells = new Set(cells.filter((cell) => cell.tieMark).map((cell) => `${cell.col}:${cell.row}`))
  const faintCells = new Set(cells.filter((cell) => !cell.tieMark && cell.faintTie).map((cell) => `${cell.col}:${cell.row}`))
  const readings = decoded.sequences.map((sequence) => {
    const drawn = buildBigRoad(toRounds(sequence))
    const at = (spotted: ReadonlySet<string>): Spot[] => drawn.flatMap(({ col, row }, index) => (spotted.has(`${col}:${row}`) ? [{ index, col, row }] : []))
    return { sequence, marked: at(tieCells), faint: at(faintCells) }
  })
  return { ok: true, readings }
}

/** 처음 연결: 대로에서 가능한 순서를 모두 구하고 타이를 넣은 뒤 집계와 중국점으로 거른다. */
export function firstCandidates(screen: BoardSnapshot, profile: ScreenProfile): FirstResult {
  const { counts } = screen
  // 집계가 있는 화면에서 숫자를 못 읽었으면 연속 타이를 알 수 없다. 다시 읽을 때까지 기다린다.
  if (!counts && profile.parts.counts) return { ok: false, reason: 'unreadable' }
  if (counts && counts.tie > 0 && counts.total === counts.tie && screen.cells.every((cell) => cell.winner === 'tie')) {
    return { ok: true, ...checkCandidates([Array.from({ length: counts.tie }, (): Winner => 'tie')], screen, profile) }
  }
  const decoded = decodeScreen(screen, profile)
  if (!decoded.ok) return decoded

  const candidates: Winner[][] = []
  for (const { sequence, marked, faint } of decoded.readings) {
    const placed = placeTies(sequence, marked.map(({ index }) => index), faint.map(({ index }) => index), counts?.tie ?? marked.length)
    if (!placed) return { ok: false, reason: 'too-many-ties' }
    candidates.push(...placed)
  }
  const result = checkCandidates(candidates, screen, profile)
  return result.candidates.length > MAX_CANDIDATES ? { ok: false, reason: 'too-many-ties' } : { ok: true, ...result }
}
