// 슈 기록 명령과 되돌리기 (TRD 5장). 순수 함수만 두며 시각과 ID는 명령에 담겨 들어온다.
import type { LedgerCommand, Round } from './types.ts'

export const MAX_ROUNDS = 200

/** 되돌릴 수 있는 변경 수. 한 판씩 200판을 넣고 고쳐도 남도록 넉넉히 잡고, 넘으면 오래된 것부터 버린다. */
export const UNDO_LIMIT = 500

export interface LedgerState {
  readonly rounds: readonly Readonly<Round>[]
  /** 변경 전의 판 목록. 마지막 항목이 가장 최근이다. 판 객체는 목록끼리 공유한다. */
  readonly history: readonly (readonly Readonly<Round>[])[]
}

export type LedgerError =
  | { reason: 'round-not-found'; roundId: string }
  | { reason: 'round-limit-exceeded'; limit: number }
  | { reason: 'duplicate-id'; roundId: string }
  | { reason: 'nothing-to-undo' }

export type LedgerResult = { ok: true; state: LedgerState } | { ok: false; error: LedgerError }

/** 저장된 판으로 시작 상태를 만든다. 판 수와 ID는 검사하지 않으므로 검증을 마친 값을 넘긴다. */
export function createLedger(rounds: readonly Readonly<Round>[] = []): LedgerState {
  return { rounds: copy(rounds), history: [] }
}

export function applyLedger(state: LedgerState, command: LedgerCommand): LedgerResult {
  const { rounds } = state
  switch (command.type) {
    case 'append':
      // 바뀌는 것이 없는 명령(빈 append, 같은 값 edit, 같은 내용 replaceAll)은 기록 없이 같은 상태를 성공으로 돌려준다.
      if (command.rounds.length === 0) return { ok: true, state }
      return commit(state, [...rounds, ...copy(command.rounds)])

    case 'edit': {
      const index = rounds.findIndex((r) => r.id === command.roundId)
      const target = rounds[index]
      if (!target) return notFound(command.roundId)
      const { winner = target.winner, playerPair = target.playerPair, bankerPair = target.bankerPair } = command.patch
      const edited: Round = {
        ...target,
        ...(target.cards !== undefined && { cards: [...target.cards] }),
        winner,
        playerPair,
        bankerPair,
      }
      // 사람이 승자나 페어를 고쳐 예전에 읽은 카드와 어긋나면 틀린 카드는 지운다.
      if (
        edited.cards !== undefined &&
        (winner !== target.winner ||
          (playerPair !== target.playerPair && playerPair && edited.cards[0] !== edited.cards[2]) ||
          (bankerPair !== target.bankerPair && bankerPair && edited.cards[1] !== edited.cards[3]))
      ) {
        delete edited.cards
      }
      if (same(target, edited)) return { ok: true, state }
      // 사람이 고친 값은 더 이상 자동으로 읽은 값이 아니다.
      const source = target.source === 'auto' ? 'confirmed' : target.source
      return commit(state, rounds.with(index, { ...edited, source }))
    }

    case 'insert': {
      const index = rounds.findIndex((r) => r.id === command.beforeId)
      if (index < 0) return notFound(command.beforeId)
      return commit(state, rounds.toSpliced(index, 0, copyRound(command.round)))
    }

    case 'remove': {
      const index = rounds.findIndex((r) => r.id === command.roundId)
      if (index < 0) return notFound(command.roundId)
      return commit(state, rounds.toSpliced(index, 1))
    }

    case 'replaceAll': {
      const unchanged =
        command.rounds.length === rounds.length &&
        command.rounds.every((r, i) => {
          const current = rounds[i]
          return current !== undefined && same(current, r)
        })
      if (unchanged) return { ok: true, state }
      return commit(state, copy(command.rounds))
    }

    case 'undo': {
      const previous = state.history.at(-1)
      if (!previous) return { ok: false, error: { reason: 'nothing-to-undo' } }
      return { ok: true, state: { rounds: previous, history: state.history.slice(0, -1) } }
    }
  }
}

/** 새 목록의 판 수와 ID를 검사한 뒤 이전 목록을 되돌리기 기록에 남긴다. */
function commit(state: LedgerState, rounds: readonly Readonly<Round>[]): LedgerResult {
  if (rounds.length > MAX_ROUNDS) {
    return { ok: false, error: { reason: 'round-limit-exceeded', limit: MAX_ROUNDS } }
  }
  const seen = new Set<string>()
  for (const { id } of rounds) {
    if (seen.has(id)) return { ok: false, error: { reason: 'duplicate-id', roundId: id } }
    seen.add(id)
  }
  const history = [...state.history, state.rounds].slice(-UNDO_LIMIT)
  return { ok: true, state: { rounds, history } }
}

function notFound(roundId: string): LedgerResult {
  return { ok: false, error: { reason: 'round-not-found', roundId } }
}

function copyRound(round: Readonly<Round>): Round {
  return { ...round, ...(round.cards !== undefined && { cards: [...round.cards] }) }
}

function copy(rounds: readonly Readonly<Round>[]): Round[] {
  return rounds.map(copyRound)
}

function sameCards(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.length === b.length && a.every((card, index) => card === b[index])
}

function same(a: Readonly<Round>, b: Readonly<Round>): boolean {
  return (
    a.id === b.id &&
    a.winner === b.winner &&
    a.playerPair === b.playerPair &&
    a.bankerPair === b.bankerPair &&
    sameCards(a.cards, b.cards) &&
    a.source === b.source &&
    a.recordedAt === b.recordedAt
  )
}
