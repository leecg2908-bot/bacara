// 기록 중인 슈 하나를 맡는다. 화면에는 바로 반영하고 저장은 뒤에서 차례로 한다.
import {
  applyLedger,
  createLedger,
  encodeRounds,
  type DeviceStatus,
  type LedgerCommand,
  type LedgerState,
  type Round,
  type Shoe,
} from '@scoreboard/core'
import { NotWriterError, type RecorderShoeStore } from '../storage/shoeStore.ts'
import type { Readable, Recorder, RecorderSnapshot, RoundInput } from './types.ts'
import { createValue } from './value.ts'
import type { WriterLock } from './writerLock.ts'

type SaveState = DeviceStatus['saveState']

export interface RecorderController extends Recorder {
  saveState: Readable<SaveState>
  /** 처음 읽기가 끝나면 이행한다. */
  ready: Promise<void>
  /** 예약한 저장과 읽기가 모두 끝날 때까지 기다린다. */
  settled(): Promise<void>
  /** clear가 성공하면 메모리의 슈를 비운다. 진행 중인 저장이 끝난 뒤에 실행한다. */
  reset(clear: () => Promise<void>): Promise<void>
  dispose(): void
}

export interface RecorderOptions {
  shoes: RecorderShoeStore
  lock: WriterLock
  now: () => number
  newId: () => string
}

interface Current {
  shoe: Shoe
  ledger: LedgerState
  /** 아직 한 번도 저장하지 못한 슈 */
  isNew: boolean
}

const sameRounds = (a: readonly Readonly<Round>[], b: readonly Readonly<Round>[]) =>
  JSON.stringify(encodeRounds(a)) === JSON.stringify(encodeRounds(b))

/** 같은 슈이거나, 동기화가 충돌을 피해 옮긴 사본 */
export const isSameRecord = (mine: Shoe, stored: Shoe) => stored.id === mine.id || stored.conflictOf === mine.id

const withLedger = (shoe: Shoe, ledger: LedgerState): Shoe => ({ ...shoe, rounds: ledger.rounds as Round[] })

/** 저장된 판으로 시작한다. 앱을 다시 연 뒤에도 직전 판은 한 번에 되돌릴 수 있다 (US-02). */
function openLedger(rounds: readonly Readonly<Round>[]): LedgerState {
  const ledger = createLedger(rounds)
  return rounds.length > 0 ? { ...ledger, history: [ledger.rounds.slice(0, -1)] } : ledger
}

const nothingToUndo = { undo: () => Promise.resolve() }

export function createRecorder({ shoes, lock, now, newId }: RecorderOptions): RecorderController {
  const snapshot = createValue<RecorderSnapshot>({ status: 'loading', shoe: null, canUndo: false })
  const saveState = createValue<SaveState>('saved')

  let current: Current | null = null
  /** 메모리의 변경 번호와 저장을 마친 번호. 다르면 저장할 것이 있다. */
  let version = 0
  let savedVersion = 0
  /** 저장돼 있다고 알고 있는 판. 권한을 되찾을 때 다른 탭이 바꿨는지 비교한다. */
  let savedRounds: readonly Readonly<Round>[] = []
  /** 저장하지 못한 판을 쥔 사이에 다른 탭이나 동기화가 저장된 슈를 바꿨다. */
  let overtaken = false
  /** 목록에서 지웠지만 남은 판을 저장하지 못해 아직 내려놓지 못한 슈의 변경 번호. 그 뒤에 이어 적으면 슈를 다시 보여 준다. */
  let deletedAtVersion: number | null = null
  let fence: string | null = null
  let busy = 0
  /** 저장된 슈를 읽지 못했거나 토큰을 쓰지 못했다. 저장할 것이 없어도 다시 시도한다. */
  let readFailed = false
  /** 저장하지 못해 끝내지 못한 새 슈 되돌리기. 다시 시도할 때 마저 한다. */
  let unfinished: (() => Promise<void>) | null = null
  let tail: Promise<unknown> = Promise.resolve()

  const dirty = () => version !== savedVersion
  /** 저장된 슈가 내가 마지막으로 저장한 그대로다. 저장하지 못한 판을 그 뒤에 이으면 된다. */
  const isUntouched = (stored: Shoe | undefined) =>
    stored?.status === 'active' && stored.deletedAt === undefined && sameRounds(stored.rounds, savedRounds)

  function publish() {
    const status = busy > 0 ? 'loading' : 'ready'
    const shoe = current?.shoe ?? null
    const canUndo = lock.isWriter() && (current?.ledger.history.length ?? 0) > 0
    const needsClaim = dirty() && !lock.isWriter()
    // 저장한 적이 없는 새 슈는 다른 탭이 모른다. 권한을 넘기면 그 탭은 저장된 슈에 이어 적는다.
    const isOvertaken = dirty() && (overtaken || (needsClaim && current?.isNew === true))
    const last = snapshot.getSnapshot()
    const isSame = last.status === status && last.shoe === shoe && last.canUndo === canUndo
    if (!isSame || Boolean(last.isOvertaken) !== isOvertaken || Boolean(last.needsClaim) !== needsClaim) {
      snapshot.set({ status, shoe, canUndo, ...(isOvertaken && { isOvertaken }), ...(needsClaim && { needsClaim }) })
    }
  }

  /** 저장, 읽기, 슈 전환은 모두 여기서 한 번에 하나씩 실행한다. */
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = tail.then(job)
    tail = result.catch(() => {})
    return result
  }

  /** 끝날 때까지 입력을 받지 않는 작업 */
  function exclusive<T>(job: () => Promise<T>): Promise<T> {
    busy++
    publish()
    return enqueue(async () => {
      try {
        return await job()
      } finally {
        busy--
        publish()
      }
    })
  }

  function newShoe(): Shoe {
    const time = now()
    return { id: newId(), title: '', status: 'active', rounds: [], startedAt: time, updatedAt: time, revision: 0, schemaVersion: 1 }
  }

  function markSaved() {
    savedVersion = version
    savedRounds = current?.ledger.rounds ?? []
    overtaken = false
    deletedAtVersion = null
    readFailed = false
    saveState.set('saved')
  }

  async function drain(mayTakeFence = true): Promise<void> {
    // 저장된 슈를 읽지 못한 채 새 슈를 저장하면 기록하던 슈가 닫힌다.
    if (readFailed && current?.isNew && lock.isWriter()) return load()
    while (dirty() && current && lock.holdsLock()) {
      const { shoe, isNew } = current
      const saving = version
      const isRevived = deletedAtVersion !== null && saving > deletedAtVersion
      saveState.set('saving')
      try {
        // 권한을 넘기는 동안에는 새 토큰을 만들지 않는다. 받는 탭이 방금 만든 토큰을 가로채 그 탭의 저장이 튕긴다. 판은 메모리에 남아 needsClaim으로 보존된다.
        if (fence === null && !mayTakeFence) break
        fence ??= await shoes.takeFence()
        const stored = await shoes.saveRecorded(shoe, { isNew, fence, base: savedRounds, isRevived })
        if (!stored) {
          // 다른 곳에서 지운 슈다. 되살리지 않고, 저장한 적이 없는 판만 새 슈로 이어 간다.
          const known = new Set(savedRounds.map(({ id }) => id))
          const ledger = createLedger(current.ledger.rounds.filter(({ id }) => !known.has(id)))
          current = ledger.rounds.length > 0 ? { shoe: withLedger(newShoe(), ledger), ledger, isNew: true } : null
          markSaved()
          if (current) version++
          publish()
          continue
        }
        current.isNew = false
        savedVersion = saving
        savedRounds = shoe.rounds
        overtaken = false
        if (isRevived) deletedAtVersion = null
        readFailed = false
        const { id, title, revision, conflictOf } = stored
        if (id !== current.shoe.id || title !== current.shoe.title || revision !== current.shoe.revision) {
          // ID가 다르면 동기화가 원래 슈를 바꿔 사본에 저장한 것이다. 기록은 사본으로 이어 간다.
          current.shoe = { ...current.shoe, id, title, revision, ...(conflictOf !== undefined && { conflictOf }) }
        }
        publish()
      } catch (error) {
        saveState.set('failed')
        if (error instanceof NotWriterError) lock.revoke()
        return
      }
    }
    if (dirty()) saveState.set('failed')
    else if (!readFailed) saveState.set('saved')
  }

  /** 저장된 슈를 메모리에 반영한다. 판이 같으면 되돌리기 기록을 지킨다. */
  function adopt(stored: Shoe | undefined) {
    if (!stored) {
      current = null
    } else if (current && isSameRecord(current.shoe, stored) && sameRounds(current.ledger.rounds, stored.rounds)) {
      const next = withLedger(stored, current.ledger)
      const unchanged =
        next.id === current.shoe.id &&
        next.title === current.shoe.title &&
        next.status === current.shoe.status &&
        next.revision === current.shoe.revision
      current = { shoe: unchanged ? current.shoe : next, ledger: current.ledger, isNew: false }
    } else {
      const ledger = openLedger(stored.rounds)
      current = { shoe: withLedger(stored, ledger), ledger, isNew: false }
    }
    markSaved()
    publish()
  }

  function readError() {
    readFailed = true
    saveState.set('failed')
  }

  /** 기록 권한을 얻었거나 처음 열 때, 읽지 못한 뒤 다시 시도할 때 */
  async function load(): Promise<void> {
    try {
      // 토큰을 먼저 바꿔야 옛 탭의 저장이 뒤에 끼어들지 않는다. 저장 공간이 차서 쓰지 못해도 저장된 슈는 읽어서 보여 준다.
      if (lock.isWriter()) fence = await shoes.takeFence().catch(() => null)
      const active = await shoes.getActive()
      readFailed = false
      if (dirty() && current) {
        if (!lock.isWriter()) return
        overtaken = current.isNew ? active !== undefined : !isUntouched(await shoes.get(current.shoe.id))
        publish()
        if (!overtaken) return await drain()
        // 그사이 다른 탭이 바꿨다. 저장하지 못한 판은 닫힌 사본으로 남긴다.
        const id = newId()
        let copied: number | null = current.ledger.rounds.length > 0 ? null : version
        /** 이미 남긴 사본의 판. 남기는 사이에 다음 판을 적었으면 같은 사본에 이어 쓴다. */
        let base: Shoe['rounds'] | null = null
        while (copied !== version) {
          // 읽는 사이에 권한을 잃었거나 토큰을 쓰지 못했다. 판을 그대로 두고 다음 기회에 남긴다.
          if (!fence) return readError()
          copied = version
          const copy: Shoe = { ...current.shoe, id, status: 'closed', revision: 0 }
          if (!current.isNew) copy.conflictOf = current.shoe.id
          const saved = await shoes.saveRecorded(copy, base ? { isNew: false, fence, base } : { isNew: true, fence })
          // 그사이 사본이 지워졌으면 처음부터 다시 남긴다.
          if (!saved) copied = null
          base = saved && copy.rounds
        }
        current = null
      }
      adopt(active)
      if (lock.isWriter() && !fence) readError()
    } catch {
      readError()
    }
  }

  /** 남은 저장을 마친다. 저장된 슈를 읽지 못했으면 그것부터 한다. */
  const finish = () => (readFailed && !dirty() ? load() : drain())

  /** 다른 화면이나 다른 탭이 저장했을 때. notifiedAt은 변경 알림이 도착한 순간의 변경 번호다. */
  async function refresh(notifiedAt: number): Promise<void> {
    const seen = version
    try {
      if (dirty()) {
        // 저장할 것이 남아 있으면 판은 그대로 두고 이름만 따라간다.
        if (!current || current.isNew) return
        const stored = await shoes.get(current.shoe.id)
        overtaken = !isUntouched(stored)
        publish()
        if (stored?.deletedAt === undefined) {
          deletedAtVersion = null
          if (stored && current && stored.title !== current.shoe.title) {
            current.shoe = { ...current.shoe, title: stored.title }
            publish()
          }
          return
        }
        // 숨긴 뒤에 들어온 판이 있으면(아래 저장을 기다리는 사이에 들어온 판도) 그 슈를 다시 보여 주고, 지우기 전의 남은 판만 있으면 마저 저장하고 내려놓는다.
        deletedAtVersion ??= notifiedAt
        await drain()
        if (dirty()) {
          deletedAtVersion ??= seen
          return
        }
        // 저장하는 사이에 완전히 지워졌으면 이미 내려놓았다.
        if (current && (await shoes.get(current.shoe.id))?.deletedAt === undefined) return
      }
      const active = await shoes.getActive()
      // 읽는 동안 입력이 있었으면 그 저장의 알림에서 다시 읽는다. 그사이 숨긴 슈에 적은 것이면 사라지지 않게 다시 보여 준다.
      if (seen === version) adopt(active)
      else if (!active && current && !current.isNew && (await shoes.get(current.shoe.id))?.deletedAt !== undefined) {
        deletedAtVersion ??= seen
      }
    } catch {
      readError()
    }
  }

  function apply(command: LedgerCommand) {
    if (busy > 0) return { reason: 'loading' as const }
    if (!lock.isWriter()) return { reason: 'not-writer' as const }
    const ledger = current?.ledger ?? createLedger()
    const result = applyLedger(ledger, command)
    if (!result.ok) return result.error
    if (result.state !== ledger) {
      current = {
        shoe: withLedger({ ...(current?.shoe ?? newShoe()), updatedAt: now() }, result.state),
        ledger: result.state,
        isNew: current?.isNew ?? true,
      }
      version++
      unfinished = null
      publish()
    }
    if (dirty()) {
      saveState.set('saving')
      void enqueue(drain)
    }
    return null
  }

  const newRound = (input: RoundInput, source: Round['source']): Round => ({
    id: newId(),
    winner: input.winner,
    playerPair: input.playerPair,
    bankerPair: input.bankerPair,
    ...(input.cards !== undefined && { cards: [...input.cards] }),
    source,
    recordedAt: now(),
  })

  /** 저장하지 못한 판이 있으면 다른 슈로 바꾸지 않는다. */
  const wouldLoseRounds = () => dirty() && (current?.ledger.rounds.length ?? 0) > 0

  /** 새 슈를 시작하기 전의 슈. 그사이 동기화가 다른 기기의 판과 겹치지 않게 내 판을 사본으로 옮겼으면 그 사본이다. */
  async function idOfPrevious({ shoe, ledger }: Current): Promise<string> {
    const isMine = (stored: Shoe | undefined) => stored !== undefined && isSameRecord(shoe, stored) && sameRounds(stored.rounds, ledger.rounds)
    if (isMine(await shoes.get(shoe.id))) return shoe.id
    return (await shoes.list()).find(isMine)?.id ?? shoe.id
  }

  async function undoStart(previous: Current, startedId: string): Promise<void> {
    if (!lock.isWriter()) return
    await exclusive(async () => {
      unfinished = null
      await drain()
      if (!lock.isWriter() || current?.shoe.id !== startedId) return
      const retry = () => undoStart(previous, startedId)
      if (wouldLoseRounds()) {
        unfinished = retry
        return
      }
      const { isNew } = current
      const empty = current.ledger.rounds.length === 0
      try {
        // 새 슈에 판이 있으면 지우지 않는다. reopen이 닫아서 목록에 남는다.
        const reopened = await shoes.reopen(await idOfPrevious(previous))
        if (!reopened) return
        if (empty && !isNew) await shoes.discard(startedId, { ifEmpty: true })
        const ledger = sameRounds(previous.ledger.rounds, reopened.rounds) ? previous.ledger : openLedger(reopened.rounds)
        current = { shoe: withLedger(reopened, ledger), ledger, isNew: false }
        markSaved()
      } catch {
        unfinished = retry
        saveState.set('failed')
      }
    })
  }

  let writer = false
  let started = false
  const stops = [
    lock.subscribe(() => {
      const next = lock.isWriter()
      if (!lock.holdsLock()) fence = null
      if (next !== writer) {
        writer = next
        unfinished = null
        if (next && started) {
          fence = null
          void exclusive(load)
        }
      }
      publish()
    }),
    shoes.subscribe(() => {
      const at = version
      void enqueue(() => refresh(at))
    }),
  ]
  lock.setBeforeRelease(() => enqueue(() => drain(false)))

  const ready = exclusive(async () => {
    await lock.start()
    writer = lock.isWriter()
    started = true
    await load()
  })

  return {
    getSnapshot: snapshot.getSnapshot,
    subscribe: snapshot.subscribe,
    saveState,
    ready,

    record: (input, source = 'manual') => apply({ type: 'append', rounds: [newRound(input, source)] }),
    dispatch: apply,
    insertBefore: (beforeId, input) => apply({ type: 'insert', beforeId, round: newRound(input, 'manual') }),

    async startNewShoe() {
      if (busy > 0 || !lock.isWriter() || !current?.ledger.rounds.length) return nothingToUndo
      return exclusive(async () => {
        await finish()
        if (!current || dirty() || !lock.isWriter()) return nothingToUndo
        const previous = current
        const shoe = newShoe()
        current = { shoe, ledger: createLedger(), isNew: true }
        version++
        publish()
        await drain()
        let used = false
        return {
          async undo() {
            if (used) return
            used = true
            await undoStart(previous, shoe.id)
          },
        }
      })
    },

    async openShoe(id) {
      if (busy > 0 || !lock.isWriter()) return false
      if (current?.shoe.id === id) return true
      return exclusive(async () => {
        await finish()
        if (wouldLoseRounds() || !lock.isWriter()) return false
        const left = current
        try {
          const reopened = await shoes.reopen(id)
          if (!reopened) return false
          current = null
          unfinished = null
          adopt(reopened)
          // 판도 이름도 없는 슈는 목록에 남기지 않는다. 지우지 못해도 여는 데에는 상관없다.
          if (left && !left.isNew && left.ledger.rounds.length === 0 && !left.shoe.title) await shoes.discard(left.shoe.id, { ifEmpty: true }).catch(() => {})
          return true
        } catch {
          saveState.set('failed')
          return false
        }
      })
    },

    retrySave: () =>
      unfinished?.() ??
      (readFailed && !dirty()
        ? exclusive(load)
        : enqueue(async () => {
            if (dirty()) saveState.set('saving')
            await finish()
          })),

    reset: (clear) =>
      exclusive(async () => {
        await clear()
        current = null
        unfinished = null
        markSaved()
      }),

    async settled() {
      let seen: Promise<unknown>
      do {
        seen = tail
        await seen
      } while (seen !== tail)
    },

    dispose() {
      for (const stop of stops) stop()
    },
  }
}
