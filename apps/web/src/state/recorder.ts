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

export function createValue<T>(initial: T): Readable<T> & { set(next: T): void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    set(next) {
      if (Object.is(next, value)) return
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

interface Current {
  shoe: Shoe
  ledger: LedgerState
  /** 아직 한 번도 저장하지 못한 슈 */
  isNew: boolean
}

const sameRounds = (a: readonly Readonly<Round>[], b: readonly Readonly<Round>[]) =>
  JSON.stringify(encodeRounds(a)) === JSON.stringify(encodeRounds(b))

const withLedger = (shoe: Shoe, ledger: LedgerState): Shoe => ({ ...shoe, rounds: ledger.rounds as Round[] })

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
  let fence: string | null = null
  let busy = 0
  let readFailed = false
  let tail: Promise<unknown> = Promise.resolve()

  const dirty = () => version !== savedVersion

  function publish() {
    const status = busy > 0 ? 'loading' : 'ready'
    const shoe = current?.shoe ?? null
    const canUndo = lock.isWriter() && (current?.ledger.history.length ?? 0) > 0
    const last = snapshot.getSnapshot()
    if (last.status !== status || last.shoe !== shoe || last.canUndo !== canUndo) {
      snapshot.set({ status, shoe, canUndo })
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

  function markSaved() {
    savedVersion = version
    savedRounds = current?.ledger.rounds ?? []
    readFailed = false
    saveState.set('saved')
  }

  async function drain(): Promise<void> {
    while (dirty() && current && lock.holdsLock()) {
      const { shoe, isNew } = current
      const saving = version
      saveState.set('saving')
      try {
        fence ??= await shoes.takeFence()
        const stored = await shoes.saveRecorded(shoe, { isNew, fence })
        if (!stored) {
          // 다른 곳에서 지운 슈다. 되살리지 않는다.
          current = null
          markSaved()
          publish()
          return
        }
        current.isNew = false
        savedVersion = saving
        savedRounds = shoe.rounds
        readFailed = false
        if (stored.title !== current.shoe.title || stored.revision !== current.shoe.revision) {
          current.shoe = { ...current.shoe, title: stored.title, revision: stored.revision }
          publish()
        }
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
    } else if (current?.shoe.id === stored.id && sameRounds(current.ledger.rounds, stored.rounds)) {
      const next = withLedger(stored, current.ledger)
      const unchanged =
        next.title === current.shoe.title &&
        next.status === current.shoe.status &&
        next.revision === current.shoe.revision
      current = { shoe: unchanged ? current.shoe : next, ledger: current.ledger, isNew: false }
    } else {
      const ledger = createLedger(stored.rounds)
      current = { shoe: withLedger(stored, ledger), ledger, isNew: false }
    }
    markSaved()
    publish()
  }

  function readError() {
    readFailed = true
    saveState.set('failed')
  }

  /** 기록 권한을 얻었거나 처음 열 때. 토큰을 먼저 바꿔야 옛 탭의 저장이 뒤에 끼어들지 않는다. */
  async function load(): Promise<void> {
    try {
      if (lock.isWriter()) fence = await shoes.takeFence()
      const active = await shoes.getActive()
      if (dirty() && current) {
        if (!lock.isWriter()) return
        const mine = current.isNew ? undefined : await shoes.get(current.shoe.id)
        const untouched = current.isNew
          ? !active
          : mine?.status === 'active' && mine.deletedAt === undefined && sameRounds(mine.rounds, savedRounds)
        if (untouched) return await drain()
        // 그사이 다른 탭이 바꿨다. 저장하지 못한 판은 닫힌 사본으로 남긴다.
        if (current.ledger.rounds.length > 0 && fence) {
          const copy: Shoe = { ...current.shoe, id: newId(), status: 'closed', revision: 0 }
          if (!current.isNew) copy.conflictOf = current.shoe.id
          await shoes.saveRecorded(copy, { isNew: true, fence })
        }
        current = null
      }
      adopt(active)
    } catch {
      readError()
    }
  }

  /** 다른 화면이나 다른 탭이 저장했을 때 */
  async function refresh(): Promise<void> {
    const seen = version
    try {
      if (dirty()) {
        // 저장할 것이 남아 있으면 판은 그대로 두고 이름만 따라간다.
        if (!current || current.isNew) return
        const stored = await shoes.get(current.shoe.id)
        if (stored && current && stored.title !== current.shoe.title) {
          current.shoe = { ...current.shoe, title: stored.title }
          publish()
        }
        return
      }
      const active = await shoes.getActive()
      // 읽는 동안 입력이 있었으면 그 저장의 알림에서 다시 읽는다.
      if (seen === version) adopt(active)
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
      const time = now()
      const shoe: Shoe = current?.shoe ?? {
        id: newId(),
        title: '',
        status: 'active',
        rounds: [],
        startedAt: time,
        updatedAt: time,
        revision: 0,
        schemaVersion: 1,
      }
      current = {
        shoe: withLedger({ ...shoe, updatedAt: time }, result.state),
        ledger: result.state,
        isNew: current?.isNew ?? true,
      }
      version++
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
    source,
    recordedAt: now(),
  })

  /** 저장하지 못한 판이 있으면 다른 슈로 바꾸지 않는다. */
  const wouldLoseRounds = () => dirty() && (current?.ledger.rounds.length ?? 0) > 0

  async function undoStart(previous: Current, startedId: string): Promise<void> {
    if (busy > 0 || !lock.isWriter()) return
    await exclusive(async () => {
      if (current?.shoe.id !== startedId) return
      await drain()
      if (!current || wouldLoseRounds() || !lock.isWriter()) return
      const { isNew } = current
      const empty = current.ledger.rounds.length === 0
      try {
        // 새 슈에 판이 있으면 지우지 않는다. reopen이 닫아서 목록에 남는다.
        const reopened = await shoes.reopen(previous.shoe.id)
        if (!reopened) return
        if (empty && !isNew) await shoes.discard(startedId)
        const ledger = sameRounds(previous.ledger.rounds, reopened.rounds)
          ? previous.ledger
          : createLedger(reopened.rounds)
        current = { shoe: withLedger(reopened, ledger), ledger, isNew: false }
        markSaved()
      } catch {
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
        if (next && started) {
          fence = null
          void exclusive(load)
        }
      }
      publish()
    }),
    shoes.subscribe(() => void enqueue(refresh)),
  ]
  lock.setBeforeRelease(() => enqueue(drain))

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
        await drain()
        if (!current || dirty() || !lock.isWriter()) return nothingToUndo
        const previous = current
        const time = now()
        const ledger = createLedger()
        const shoe: Shoe = {
          id: newId(),
          title: '',
          status: 'active',
          rounds: [],
          startedAt: time,
          updatedAt: time,
          revision: 0,
          schemaVersion: 1,
        }
        current = { shoe, ledger, isNew: true }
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
        await drain()
        if (wouldLoseRounds() || !lock.isWriter()) return false
        try {
          const reopened = await shoes.reopen(id)
          if (!reopened) return false
          current = null
          adopt(reopened)
          return true
        } catch {
          saveState.set('failed')
          return false
        }
      })
    },

    retrySave: () =>
      enqueue(async () => {
        if (!dirty() && readFailed) await load()
        else {
          if (dirty()) saveState.set('saving')
          await drain()
        }
      }),

    reset: (clear) =>
      exclusive(async () => {
        await clear()
        current = null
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
