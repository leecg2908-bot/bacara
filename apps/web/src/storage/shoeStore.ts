// 슈 기기 저장 (DB 설계 6장, G-05). shoes와 outbox는 항상 한 트랜잭션으로 기록한다.
import { cleanTitle, decodeShoeExport, encodeRounds, planImport, toSyncShoe, type Round, type Shoe } from '@scoreboard/core'
import type { ShoeStore } from '../state/types.ts'
import type { LockManagerLike } from '../state/writerLock.ts'
import { browserChannel, requestResult, transact, type ChannelFactory } from './db.ts'

/** 서버의 슈와 견주는 내용. rounds는 판을 글자로 바꾼 값이다. */
export interface ShoeContent {
  rounds: string
  title: string
}

export interface OutboxEntry {
  shoeId: string
  op: 'put' | 'delete'
  revision: number
  queuedAt: number
  /** 마지막으로 보낸 것. 응답을 받지 못했을 때 서버의 슈가 내가 보낸 것인지 알아본다. isRefused면 서버가 받지 않았다. */
  sent?: ShoeContent & { isRefused?: boolean }
  /** 서버와 마지막으로 같았던 것. 이 기기가 무엇을 바꿨는지 알아본다. 서버에 올린 적이 없으면 없다. */
  base?: ShoeContent
}

/** settings의 'sync' 항목. 로그인 상태와 어디까지 받았는지 */
export interface SyncRecord {
  /** 계정의 ID. 로그아웃한 뒤 다시 로그인한 계정이 같은 서버 기록을 보는지 비교한다. */
  owner: string
  /** 로그아웃하면 null */
  email: string | null
  expired: boolean
  cursor: string | null
  lastSyncedAt: number | null
  /** 받다가 읽지 못하고 건너뛴 슈의 가장 높은 schemaVersion. 앱이 그 버전을 알게 되면 처음부터 다시 받고 지운다. */
  unsupportedVersion?: number
  /** 모르는 키나 버전이 든 슈를 건너뛰었을 때 앱이 알던 형식(SYNC_FORMAT). 앱의 형식이 달라지면 처음부터 다시 받고 지운다. */
  skippedFormat?: string
}

/** 한 트랜잭션 안에서 슈를 바꾸는 도구. 동기화가 쓴다. */
export interface ShoeWriter {
  tx: IDBTransaction
  /** 커밋한 뒤 화면과 다른 탭에 알린다. */
  changed(): void
  load(id: string): Promise<Shoe | undefined>
  /** 서버에서 받은 것처럼 다시 보낼 필요가 없는 저장 */
  putOnly(shoe: Shoe): Promise<void>
  putAndQueue(shoe: Shoe): Promise<void>
  remove(id: string): Promise<void>
  /** 모든 슈를 서버에 올린 적이 없는 상태로 되돌리고 다시 보낼 목록에 넣는다. */
  detachAll(): Promise<void>
}

/** 다른 탭이 기록 권한을 가져간 뒤의 저장 */
export class NotWriterError extends Error {
  constructor() {
    super('another tab holds the writer token')
    this.name = 'NotWriterError'
  }
}

export interface RecorderShoeStore extends ShoeStore {
  /** 기록 권한 토큰을 새로 만든다. 이전 토큰으로 하는 저장은 거절된다. */
  takeFence(): Promise<string>
  /**
   * 토큰이 최신일 때만 저장한다. 저장한 적이 있는데 지워진 슈는 되살리지 않고 null.
   * 저장된 판이 base와 다르면 동기화가 바꾼 것이다. 덮어쓰지 않고 새 ID의 사본에 저장해 돌려준다.
   * isRevived면 지우려고 숨긴 슈에 이어 적은 것이므로 다시 보여 준다.
   */
  saveRecorded(shoe: Shoe, options: { isNew: boolean; fence: string; base?: readonly Readonly<Round>[]; isRevived?: boolean }): Promise<Shoe | null>
  /** 숨기지 않은 슈도 바로 지운다. ifEmpty면 저장된 슈에 판도 이름도 없을 때만 지운다. 화면이 읽은 뒤에 동기화가 채웠을 수 있다. */
  discard(id: string, options?: { ifEmpty: boolean }): Promise<void>
  /** 슈, outbox, calibrations를 지운다. 설정은 남긴다. */
  clearAll(): Promise<void>
  change<T>(body: (writer: ShoeWriter) => Promise<T>): Promise<T>
  dispose(): void
}

export interface ShoeStoreOptions {
  db: IDBDatabase | null
  now: () => number
  newId: () => string
  undoWindowMs: number
  createChannel?: ChannelFactory
  /** 다른 탭에 되돌리기 알림이 떠 있는지 안다. 없으면 되돌리기 시간으로만 판단한다. */
  locks?: LockManagerLike | undefined
}

const FENCE_KEY = 'writer'
export const SYNC_KEY = 'sync'

/** 판이 같은지 비교하는 값 */
const roundsKey = ({ rounds }: { rounds: readonly Readonly<Round>[] }) => JSON.stringify(encodeRounds(rounds).rounds)
export const contentOf = (shoe: Shoe): ShoeContent => ({ rounds: roundsKey(shoe), title: shoe.title })
export { cleanTitle }

/** 저장 형식에 맞으면 슈를, 아니면 undefined. 서버, 내보내기와 같은 검증을 쓴다. */
function readShoe(value: unknown): Shoe | undefined {
  try {
    const shoe = value as Shoe
    const pairs = shoe.rounds.every((r) => typeof r.playerPair === 'boolean' && typeof r.bankerPair === 'boolean')
    if (!pairs) return undefined
    const result = decodeShoeExport({
      format: 'baccarat-scoreboard',
      v: 1,
      shoes: [{ ...toSyncShoe(shoe), ...(shoe.conflictOf !== undefined && { conflictOf: shoe.conflictOf }) }],
    })
    return result.ok ? result.value[0] : undefined
  } catch {
    return undefined
  }
}

export function createShoeStore(options: ShoeStoreOptions): RecorderShoeStore {
  const { db, now, newId, undoWindowMs, locks } = options
  const listeners = new Set<() => void>()
  const channel = (options.createChannel ?? browserChannel)(`${db?.name ?? 'none'}:shoes`)

  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  /** 숨긴 슈가 있을 수 있다. 없는 것을 알면 동기화할 때마다 지난 슈를 모두 읽지 않는다. */
  let mayHaveHidden = true
  if (channel) {
    channel.onmessage = () => {
      // 다른 탭이 숨겼을 수 있다.
      mayHaveHidden = true
      emit()
    }
  }

  /** 이 탭에서 숨기고 되돌릴지 아직 정하지 않은 슈. 알림을 가리키고 있으면 몇 분이고 이어진다. 잠금은 탭이 닫히면 저절로 풀린다. */
  const undoable = new Map<string, () => void>()
  const lockOf = (id: string) => `${db?.name ?? 'none'}:undo:${id}`
  function keepUndoable(id: string) {
    const kept = new Promise<void>((resolve) => undoable.set(id, resolve))
    locks?.request(lockOf(id), {}, () => kept).catch(() => {})
  }
  function decide(id: string) {
    undoable.get(id)?.()
    undoable.delete(id)
  }
  /** 되돌리기 알림이 어느 탭에도 떠 있지 않다. */
  async function isAbandoned(id: string): Promise<boolean> {
    if (undoable.has(id)) return false
    if (!locks) return true
    // 잠금을 쓸 수 없는 브라우저는 거절한다.
    return locks.request(lockOf(id), { ifAvailable: true }, (lock) => lock !== null).then(Boolean, () => true)
  }

  const read = <T>(body: (tx: IDBTransaction) => Promise<T>) => transact(db, ['shoes'], 'readonly', body)

  /** body가 changed를 부른 경우에만 커밋 뒤에 알린다. */
  async function write<T>(body: (tx: IDBTransaction, changed: () => void) => Promise<T>): Promise<T> {
    let dirty = false
    const result = await transact(db, ['shoes', 'outbox', 'settings', 'calibrations'], 'readwrite', (tx) =>
      body(tx, () => (dirty = true)),
    )
    if (dirty) {
      emit()
      channel?.postMessage('changed')
    }
    return result
  }

  const rawGet = (tx: IDBTransaction, id: string): Promise<unknown> =>
    requestResult(tx.objectStore('shoes').get(id))
  const rawAll = (tx: IDBTransaction): Promise<unknown[]> =>
    requestResult(tx.objectStore('shoes').index('startedAt').getAll())

  const load = async (tx: IDBTransaction, id: string) => readShoe(await rawGet(tx, id))

  const isShown = (shoe: Shoe | undefined): shoe is Shoe => shoe !== undefined && shoe.deletedAt === undefined
  const visible = async (tx: IDBTransaction) => (await rawAll(tx)).map(readShoe).filter(isShown).reverse()

  /** 기록 중인 슈만 읽는다. 판을 저장할 때마다 부르므로 지난 슈까지 읽으면 쌓일수록 느려진다. 숨긴 슈도 들어 있을 수 있다. */
  const allActive = async (tx: IDBTransaction) =>
    ((await requestResult(tx.objectStore('shoes').index('status').getAll('active'))) as unknown[]).map(readShoe)
  const findActive = async (tx: IDBTransaction): Promise<Shoe | undefined> =>
    (await allActive(tx)).filter(isShown).sort((a, b) => b.startedAt - a.startedAt)[0]

  async function queue(tx: IDBTransaction, shoeId: string, op: OutboxEntry['op'], revision: number, before?: Shoe) {
    const store = tx.objectStore('outbox')
    const previous = (await requestResult(store.get(shoeId))) as OutboxEntry | undefined
    const entry: OutboxEntry = { shoeId, op, revision, queuedAt: now() }
    if (previous?.sent) entry.sent = previous.sent
    const base = previous ? previous.base : before && contentOf(before)
    if (base) entry.base = base
    await requestResult(store.put(entry))
  }

  /** 숨긴 슈는 되돌리기 시간이 끝날 때까지 outbox에 새로 넣지 않는다. */
  async function put(tx: IDBTransaction, shoe: Shoe, changed: () => void) {
    const before = shoe.revision > 0 ? await load(tx, shoe.id) : undefined
    await requestResult(tx.objectStore('shoes').put(shoe))
    if (shoe.deletedAt === undefined) await queue(tx, shoe.id, 'put', shoe.revision, before)
    changed()
  }

  async function closeOthers(tx: IDBTransaction, keepId: string, changed: () => void) {
    for (const shoe of await allActive(tx)) {
      if (shoe && shoe.id !== keepId) await put(tx, { ...shoe, status: 'closed', updatedAt: now() }, changed)
    }
  }

  /** 이미 있는 슈는 판만 바꾼다. 이름, 상태, 숨김 표시는 전용 명령만, revision은 동기화만 바꾼다. */
  async function upsert(tx: IDBTransaction, shoe: Shoe, changed: () => void, isRevived = false): Promise<Shoe> {
    const stored = await load(tx, shoe.id)
    if (stored && isRevived) delete stored.deletedAt
    const merged = stored
      ? { ...stored, rounds: shoe.rounds, updatedAt: now() }
      : { ...shoe, title: cleanTitle(shoe.title), updatedAt: now() }
    const next = readShoe(merged)
    if (!next) throw new Error('invalid shoe')
    if (!stored && next.status === 'active') await closeOthers(tx, next.id, changed)
    await put(tx, next, changed)
    return next
  }

  async function modify(id: string, change: (shoe: Shoe) => Shoe | undefined) {
    await write(async (tx, changed) => {
      const shoe = await load(tx, id)
      const next = shoe && change(shoe)
      if (next) await put(tx, next, changed)
    })
  }

  /** 서버에 있을 수 있는 슈만 삭제를 남긴다. */
  async function remove(tx: IDBTransaction, id: string, revision: unknown, changed: () => void) {
    const before = await load(tx, id)
    await requestResult(tx.objectStore('shoes').delete(id))
    const entry = (await requestResult(tx.objectStore('outbox').get(id))) as OutboxEntry | undefined
    const known = typeof revision === 'number' && revision > 0 ? revision : 0
    // 보냈지만 응답을 못 받은 슈도 서버에 있을 수 있다.
    if (known > 0 || entry?.sent !== undefined) await queue(tx, id, 'delete', known, before)
    else await requestResult(tx.objectStore('outbox').delete(id))
    changed()
  }

  const change = <T>(body: (writer: ShoeWriter) => Promise<T>) =>
    write((tx, changed) =>
      body({
        tx,
        changed,
        load: (id) => load(tx, id),
        async putOnly(shoe) {
          await requestResult(tx.objectStore('shoes').put(shoe))
          changed()
        },
        putAndQueue: (shoe) => put(tx, shoe, changed),
        async remove(id) {
          await requestResult(tx.objectStore('shoes').delete(id))
          changed()
        },
        async detachAll() {
          await requestResult(tx.objectStore('outbox').clear())
          for (const value of await rawAll(tx)) {
            const shoe = readShoe(value)
            if (shoe) await put(tx, { ...shoe, revision: 0 }, changed)
          }
        },
      }),
    )

  /** 기록 중에 동기화가 바꾼 슈. 기록하던 판은 사본으로 이어 간다. */
  async function saveMoved(tx: IDBTransaction, shoe: Shoe, base: readonly Readonly<Round>[], changed: () => void): Promise<Shoe | undefined> {
    // 동기화가 방금 만든 사본이면 그 사본에 이어 쓴다.
    const copy = (await allActive(tx)).filter(isShown).find((item) => item.conflictOf === shoe.id)
    if (copy && roundsKey(copy) === roundsKey({ rounds: base })) return upsert(tx, { ...copy, rounds: shoe.rounds }, changed)
    const stored = await load(tx, shoe.id)
    if (!stored || roundsKey(stored) === roundsKey({ rounds: base })) return undefined
    return upsert(tx, { ...shoe, id: newId(), revision: 0, status: 'active', conflictOf: shoe.id }, changed)
  }

  type Stored = { id: string; revision?: unknown; deletedAt?: unknown } | undefined

  return {
    list: () => read(visible),
    get: (id) => read((tx) => load(tx, id)),
    getActive: () => read(findActive),

    create: () =>
      write(async (tx, changed) => {
        const time = now()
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
        await closeOthers(tx, shoe.id, changed)
        await put(tx, shoe, changed)
        return shoe
      }),

    save: (shoe) => write((tx, changed) => upsert(tx, shoe, changed)),

    close: (id) =>
      modify(id, (shoe) => (shoe.status === 'closed' ? undefined : { ...shoe, status: 'closed', updatedAt: now() })),

    reopen: (id) =>
      write(async (tx, changed) => {
        const shoe = await load(tx, id)
        if (!shoe || shoe.deletedAt !== undefined) return undefined
        await closeOthers(tx, id, changed)
        if (shoe.status === 'active') return shoe
        const next: Shoe = { ...shoe, status: 'active', updatedAt: now() }
        await put(tx, next, changed)
        return next
      }),

    rename: (id, title) =>
      write(async (tx, changed) => {
        const shoe = await load(tx, id)
        // 한 번도 저장하지 못한 슈다. 바꿨다고 하면 이름이 조용히 사라진다.
        if (!shoe) throw new Error('shoe is not stored')
        await put(tx, { ...shoe, title: cleanTitle(title), updatedAt: now() }, changed)
      }),

    async hide(id) {
      const hidden = await write(async (tx, changed) => {
        const shoe = await load(tx, id)
        // 한 번도 저장하지 못한 슈다. 숨겼다고 하면 저장되는 순간 되살아난다.
        if (!shoe) throw new Error('shoe is not stored')
        if (shoe.deletedAt !== undefined) return false
        await requestResult(tx.objectStore('shoes').put({ ...shoe, deletedAt: now() }))
        mayHaveHidden = true
        changed()
        return true
      })
      // 이미 숨긴 슈에 또 걸면 앞의 잠금을 풀 길이 없어 탭이 닫힐 때까지 남는다. 지금 숨긴 경우에만 건다.
      if (hidden) keepUndoable(id)
    },

    restore: (shoe) =>
      write(async (tx, changed) => {
        const stored = await load(tx, shoe.id)
        if (stored && stored.deletedAt === undefined) return
        const next = { ...(stored ?? shoe) }
        delete next.deletedAt
        if (!stored) {
          // 되돌리기를 기다리는 사이 다른 탭이 완전히 지웠다. 서버에도 지웠다고 알렸을 수 있어 새 슈로 올린다.
          next.id = newId()
          next.revision = 0
          if (await findActive(tx)) next.status = 'closed'
        }
        await put(tx, next, changed)
      }).finally(() => decide(shoe.id)),

    purge: (id) =>
      write(async (tx, changed) => {
        const value = (await rawGet(tx, id)) as Stored
        // 되살린 슈는 늦게 도착한 purge로 지우지 않는다.
        if (value?.deletedAt !== undefined) await remove(tx, id, value.revision, changed)
      }).finally(() => decide(id)),

    async purgeExpired() {
      if (!mayHaveHidden) return
      const hidden = ((await read(rawAll)) as NonNullable<Stored>[]).filter(({ deletedAt }) => typeof deletedAt === 'number')
      const abandoned = new Set<string>()
      for (const { id } of hidden) if (await isAbandoned(id)) abandoned.add(id)
      mayHaveHidden = await write(async (tx, changed) => {
        const limit = now() - undoWindowMs
        let isLeft = false
        for (const value of (await rawAll(tx)) as NonNullable<Stored>[]) {
          if (typeof value.deletedAt !== 'number') continue
          if (value.deletedAt <= limit && abandoned.has(value.id)) await remove(tx, value.id, value.revision, changed)
          else isLeft = true
        }
        return isLeft
      })
    },

    importShoes: (backup) =>
      write(async (tx, changed) => {
        const added = planImport(await visible(tx), backup).filter(({ action }) => action !== 'same')
        for (const { shoe, action } of added) {
          // 되돌리기를 기다리는 슈와 서버에 아직 알리지 않은 삭제는 그대로 둔다. 같은 ID로 넣으면 그 삭제가 사라진다.
          const isTaken = (await rawGet(tx, shoe.id)) !== undefined || (await requestResult(tx.objectStore('outbox').get(shoe.id))) !== undefined
          const next = readShoe({
            ...shoe,
            id: isTaken ? newId() : shoe.id,
            title: cleanTitle(shoe.title),
            status: 'closed',
            updatedAt: now(),
            // 백업한 뒤에 계정을 바꿨거나 서버에서 지웠을 수 있다. 처음 올리는 슈로 두면 동기화가 서버의 것과 견준다.
            revision: 0,
            ...(action === 'copy' && { conflictOf: shoe.id }),
          })
          if (!next) throw new Error('invalid shoe')
          await put(tx, next, changed)
        }
        return added.length
      }),

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    takeFence: () =>
      write(async (tx) => {
        const token = newId()
        await requestResult(tx.objectStore('settings').put({ key: FENCE_KEY, value: token }))
        return token
      }),

    saveRecorded: (shoe, { isNew, fence, base, isRevived }) =>
      write(async (tx, changed) => {
        const held = (await requestResult(tx.objectStore('settings').get(FENCE_KEY))) as
          | { value: unknown }
          | undefined
        if (!held) {
          // 앱을 연 채로 사이트 데이터를 지웠다. 화면에 남은 슈를 처음처럼 저장한다.
          await requestResult(tx.objectStore('settings').put({ key: FENCE_KEY, value: fence }))
          return upsert(tx, { ...shoe, revision: 0 }, changed)
        }
        if (held.value !== fence) throw new NotWriterError()
        if (isNew) {
          // 저장하기 전에 백업 가져오기 등이 같은 ID로 닫힌 슈를 먼저 넣었으면 판을 덮어쓰지 않고 기록 중인 상태를 지킨다.
          const existing = await load(tx, shoe.id)
          if (existing) {
            if (roundsKey(existing) !== roundsKey(shoe)) {
              return upsert(tx, { ...shoe, id: newId(), revision: 0, status: 'active', conflictOf: shoe.id }, changed)
            }
            await closeOthers(tx, existing.id, changed)
            const reopened: Shoe = { ...existing, status: 'active', updatedAt: now(), ...(isRevived && { deletedAt: undefined }) }
            if (isRevived) delete reopened.deletedAt
            await put(tx, reopened, changed)
            return reopened
          }
        }
        const moved = !isNew && base ? await saveMoved(tx, shoe, base, changed) : undefined
        if (moved) return moved
        return isNew || (await rawGet(tx, shoe.id)) !== undefined ? upsert(tx, shoe, changed, isRevived) : null
      }),

    discard: (id, { ifEmpty } = { ifEmpty: false }) =>
      write(async (tx, changed) => {
        const value = (await rawGet(tx, id)) as Stored
        if (!value) return
        if (ifEmpty) {
          const shoe = readShoe(value)
          if (!shoe || shoe.rounds.length > 0 || shoe.title) return
        }
        await remove(tx, id, value.revision, changed)
      }),

    clearAll: () =>
      write(async (tx, changed) => {
        for (const name of ['shoes', 'outbox', 'calibrations']) await requestResult(tx.objectStore(name).clear())
        // 로그인해 있으면 서버 기록을 처음부터 다시 받는다. 화면이 지우기 전에 알린다.
        const store = tx.objectStore('settings')
        const sync = (await requestResult(store.get(SYNC_KEY))) as { value: SyncRecord } | undefined
        if (sync) await requestResult(store.put({ key: SYNC_KEY, value: { ...sync.value, cursor: null } }))
        changed()
      }),

    change,

    dispose() {
      for (const id of [...undoable.keys()]) decide(id)
      listeners.clear()
      channel?.close()
    },
  }
}
