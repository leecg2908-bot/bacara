// 슈 기기 저장 (DB 설계 6장, G-05). shoes와 outbox는 항상 한 트랜잭션으로 기록한다.
import { decodeShoeExport, MAX_TITLE_LENGTH, toSyncShoe, type Shoe } from '@scoreboard/core'
import type { ShoeStore } from '../state/types.ts'
import { browserChannel, requestResult, transact, type ChannelFactory } from './db.ts'

export interface OutboxEntry {
  shoeId: string
  op: 'put' | 'delete'
  revision: number
  queuedAt: number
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
  /** 토큰이 최신일 때만 저장한다. 저장한 적이 있는데 지워진 슈는 되살리지 않고 null. */
  saveRecorded(shoe: Shoe, options: { isNew: boolean; fence: string }): Promise<Shoe | null>
  /** 숨기지 않은 슈도 바로 지운다. 새 슈 시작을 취소할 때만 쓴다. */
  discard(id: string): Promise<void>
  /** 슈, outbox, calibrations를 지운다. 설정은 남긴다. */
  clearAll(): Promise<void>
  dispose(): void
}

export interface ShoeStoreOptions {
  db: IDBDatabase | null
  now: () => number
  newId: () => string
  undoWindowMs: number
  createChannel?: ChannelFactory
}

const FENCE_KEY = 'writer'

export function cleanTitle(title: string): string {
  return [...title.replaceAll('\u0000', '').trim()].slice(0, MAX_TITLE_LENGTH).join('').trimEnd()
}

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
  const { db, now, newId, undoWindowMs } = options
  const listeners = new Set<() => void>()
  const channel = (options.createChannel ?? browserChannel)(`${db?.name ?? 'none'}:shoes`)

  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  if (channel) channel.onmessage = emit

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

  const visible = async (tx: IDBTransaction) =>
    (await rawAll(tx))
      .map(readShoe)
      .filter((shoe): shoe is Shoe => shoe !== undefined && shoe.deletedAt === undefined)
      .reverse()

  async function queue(tx: IDBTransaction, shoeId: string, op: OutboxEntry['op'], revision: number) {
    const entry: OutboxEntry = { shoeId, op, revision, queuedAt: now() }
    await requestResult(tx.objectStore('outbox').put(entry))
  }

  /** 숨긴 슈는 되돌리기 시간이 끝날 때까지 outbox에 새로 넣지 않는다. */
  async function put(tx: IDBTransaction, shoe: Shoe, changed: () => void) {
    await requestResult(tx.objectStore('shoes').put(shoe))
    if (shoe.deletedAt === undefined) await queue(tx, shoe.id, 'put', shoe.revision)
    changed()
  }

  async function closeOthers(tx: IDBTransaction, keepId: string, changed: () => void) {
    const active: unknown[] = await requestResult(tx.objectStore('shoes').index('status').getAll('active'))
    for (const value of active) {
      const shoe = readShoe(value)
      if (shoe && shoe.id !== keepId) await put(tx, { ...shoe, status: 'closed', updatedAt: now() }, changed)
    }
  }

  /** 이미 있는 슈는 판만 바꾼다. 이름, 상태, 숨김 표시는 전용 명령만 바꾼다. */
  async function upsert(tx: IDBTransaction, shoe: Shoe, changed: () => void): Promise<Shoe> {
    const stored = await load(tx, shoe.id)
    const merged = stored
      ? { ...stored, rounds: shoe.rounds, revision: Math.max(stored.revision, shoe.revision), updatedAt: now() }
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
    await requestResult(tx.objectStore('shoes').delete(id))
    if (typeof revision === 'number' && revision > 0) await queue(tx, id, 'delete', revision)
    else await requestResult(tx.objectStore('outbox').delete(id))
    changed()
  }

  type Stored = { id: string; revision?: unknown; deletedAt?: unknown } | undefined

  return {
    list: () => read(visible),
    get: (id) => read((tx) => load(tx, id)),
    getActive: () => read(async (tx) => (await visible(tx)).find((shoe) => shoe.status === 'active')),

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

    rename: (id, title) => modify(id, (shoe) => ({ ...shoe, title: cleanTitle(title), updatedAt: now() })),

    hide: (id) =>
      write(async (tx, changed) => {
        const shoe = await load(tx, id)
        if (!shoe || shoe.deletedAt !== undefined) return
        await requestResult(tx.objectStore('shoes').put({ ...shoe, deletedAt: now() }))
        changed()
      }),

    restore: (id) =>
      modify(id, (shoe) => {
        if (shoe.deletedAt === undefined) return undefined
        const next = { ...shoe }
        delete next.deletedAt
        return next
      }),

    purge: (id) =>
      write(async (tx, changed) => {
        const value = (await rawGet(tx, id)) as Stored
        // 되살린 슈는 늦게 도착한 purge로 지우지 않는다.
        if (value?.deletedAt !== undefined) await remove(tx, id, value.revision, changed)
      }),

    purgeExpired: () =>
      write(async (tx, changed) => {
        const limit = now() - undoWindowMs
        for (const value of (await rawAll(tx)) as NonNullable<Stored>[]) {
          if (typeof value.deletedAt === 'number' && value.deletedAt <= limit) {
            await remove(tx, value.id, value.revision, changed)
          }
        }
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

    saveRecorded: (shoe, { isNew, fence }) =>
      write(async (tx, changed) => {
        const held = (await requestResult(tx.objectStore('settings').get(FENCE_KEY))) as
          | { value: unknown }
          | undefined
        if (held?.value !== fence) throw new NotWriterError()
        if (!isNew && (await rawGet(tx, shoe.id)) === undefined) return null
        return upsert(tx, shoe, changed)
      }),

    discard: (id) =>
      write(async (tx, changed) => {
        const value = (await rawGet(tx, id)) as Stored
        if (value) await remove(tx, id, value.revision, changed)
      }),

    clearAll: () =>
      write(async (tx, changed) => {
        for (const name of ['shoes', 'outbox', 'calibrations']) await requestResult(tx.objectStore(name).clear())
        changed()
      }),

    dispose() {
      listeners.clear()
      channel?.close()
    },
  }
}
