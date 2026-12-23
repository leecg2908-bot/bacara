// 동기화가 쓰는 기기 저장소. 서버 응답을 반영하는 규칙이 모두 여기에 있다 (TRD 7장, DB 설계 5~6장).
// 판이 다르면 합치지 않고 기기 슈를 사본으로 옮긴다. 어느 쪽의 판도 버리지 않는다.
import { decodeSyncShoe } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { requestResult, transact } from './db.ts'
import { roundsKey, SYNC_KEY } from './shoeStore.ts'
import type { OutboxEntry, RecorderShoeStore, ShoeWriter, SyncRecord } from './shoeStore.ts'

export type Push = { op: 'put'; shoe: Shoe } | { op: 'delete'; id: string; revision: number }

export interface SyncStore {
  readRecord(): Promise<SyncRecord | null>
  writeRecord(patch: Partial<SyncRecord>): Promise<void>
  /** 로그인한 계정을 정한다. 지난번과 다른 계정이면 모든 슈를 처음 올리는 것으로 되돌린다. */
  setOwner(owner: string, email: string): Promise<void>
  /** 서버 계정이 사라졌을 때. 기기 슈는 남기고 서버와의 관계만 지운다. */
  forget(): Promise<void>
  pendingIds(): Promise<string[]>
  /** 보낼 내용을 정하고, 응답을 받지 못했을 때 알아볼 수 있게 무엇을 보냈는지 남긴다. */
  preparePush(id: string): Promise<Push | null>
  finishPut(sent: Shoe, revision: number): Promise<void>
  finishDelete(id: string): Promise<void>
  /** 서버에 원래 슈가 없거나 받을 수 없을 때. 기기 슈를 새 ID로 옮겨 처음부터 올린다. */
  detach(id: string): Promise<void>
  /**
   * 받은 슈들을 반영하고 커서를 옮긴다. 형식에 맞지 않는 슈는 건너뛴다.
   * 그사이 기기 기록을 지워 커서가 expected와 다르면 아무것도 하지 않고 false.
   */
  applyRemote(shoes: readonly unknown[], cursor: string | null, expected: string | null): Promise<boolean>
  subscribe(listener: () => void): () => void
}

interface SyncStoreOptions {
  db: IDBDatabase | null
  shoes: Pick<RecorderShoeStore, 'change' | 'subscribe'>
  newId: () => string
}

const EMPTY: SyncRecord = { owner: '', email: null, expired: false, cursor: null, lastSyncedAt: null }

export function createSyncStore({ db, shoes, newId }: SyncStoreOptions): SyncStore {
  const entryOf = (tx: IDBTransaction, id: string): Promise<OutboxEntry | undefined> => requestResult(tx.objectStore('outbox').get(id))
  const putEntry = (tx: IDBTransaction, entry: OutboxEntry) => requestResult(tx.objectStore('outbox').put(entry))
  const deleteEntry = (tx: IDBTransaction, id: string) => requestResult(tx.objectStore('outbox').delete(id))

  async function recordOf(tx: IDBTransaction): Promise<SyncRecord | null> {
    const row = (await requestResult(tx.objectStore('settings').get(SYNC_KEY))) as { value: SyncRecord } | undefined
    return row?.value ?? null
  }
  const putRecord = (tx: IDBTransaction, value: SyncRecord) => requestResult(tx.objectStore('settings').put({ key: SYNC_KEY, value }))

  /** 기기 슈를 새 ID의 사본으로 옮긴다. 기록 중이던 슈면 사본이 기록을 이어받는다. */
  async function moveToCopy(writer: ShoeWriter, local: Shoe) {
    // 지우려고 숨긴 슈나 빈 슈는 남길 판이 없다.
    if (local.deletedAt !== undefined || local.rounds.length === 0) return
    await writer.putAndQueue({ ...local, id: newId(), revision: 0, conflictOf: local.id })
  }

  async function applyOne(writer: ShoeWriter, remote: Shoe) {
    const { tx } = writer
    const { id } = remote
    const local = await writer.load(id)
    const entry = await entryOf(tx, id)
    // 서버의 "기록 중"은 다른 기기의 상태다. 이 기기에서 기록 중인 슈만 active로 둔다.
    const received: Shoe = { ...remote, status: 'closed' }

    if (!local) {
      if (entry?.op === 'delete' && remote.deletedAt === undefined) {
        // 내가 보낸 뒤 응답을 못 받고 지운 슈면 삭제를 이어 간다. 다른 기기가 고친 슈면 되살린다.
        if (entry.sent === roundsKey(remote)) return void (await putEntry(tx, { ...entry, revision: remote.revision }))
        if (remote.revision <= entry.revision) return
      }
      if (entry) await deleteEntry(tx, id)
      if (remote.deletedAt === undefined) await writer.putOnly(received)
      return
    }
    if (local.revision >= remote.revision) return

    if (remote.deletedAt !== undefined) {
      if (entry || local.status === 'active') await moveToCopy(writer, local)
      await writer.remove(id)
      await deleteEntry(tx, id)
      return
    }
    const sameRounds = roundsKey(local) === roundsKey(remote)
    const rebased = { ...local, revision: remote.revision }
    if (entry && (sameRounds || entry.sent === roundsKey(remote))) {
      // 이름만 다르거나, 내가 보낸 것이 이미 저장돼 있다. 기기의 값을 이어서 올린다.
      await writer.putOnly(rebased)
      if (sameRounds && local.title === remote.title) await deleteEntry(tx, id)
      return
    }
    if (entry) {
      await moveToCopy(writer, local)
      await deleteEntry(tx, id)
      await writer.putOnly(received)
      return
    }
    // 숨긴 슈를 다른 기기에서 고쳤으면 다시 보여 준다. 이름만 바뀐 것이면 숨긴 채로 둔다.
    if (local.deletedAt !== undefined) await writer.putOnly(sameRounds ? rebased : received)
    else await writer.putOnly({ ...remote, status: local.status, ...(local.conflictOf !== undefined && { conflictOf: local.conflictOf }) })
  }

  return {
    readRecord: () => transact(db, ['settings'], 'readonly', recordOf),
    writeRecord: (patch) =>
      shoes.change(async (writer) => {
        const record = await recordOf(writer.tx)
        if (!record) return
        await putRecord(writer.tx, { ...record, ...patch })
        writer.changed()
      }),

    setOwner: (owner, email) =>
      shoes.change(async (writer) => {
        const record = await recordOf(writer.tx)
        if (record?.owner === owner) await putRecord(writer.tx, { ...record, email, expired: false })
        else {
          if (record) await writer.detachAll()
          await putRecord(writer.tx, { ...EMPTY, owner, email })
        }
        writer.changed()
      }),

    forget: () =>
      shoes.change(async (writer) => {
        await writer.detachAll()
        await requestResult(writer.tx.objectStore('settings').delete(SYNC_KEY))
        writer.changed()
      }),

    pendingIds: () => transact(db, ['outbox'], 'readonly', async (tx) => (await requestResult(tx.objectStore('outbox').getAllKeys())) as string[]),

    preparePush: (id) =>
      shoes.change(async (writer) => {
        const entry = await entryOf(writer.tx, id)
        if (!entry) return null
        if (entry.op === 'delete') return { op: 'delete', id, revision: entry.revision }
        const shoe = await writer.load(id)
        // 숨긴 슈는 지울지 되살릴지 정해진 뒤에 보낸다.
        if (shoe?.deletedAt !== undefined) return null
        if (!shoe) {
          await deleteEntry(writer.tx, id)
          return null
        }
        await putEntry(writer.tx, { ...entry, sent: roundsKey(shoe) })
        return { op: 'put', shoe }
      }),

    finishPut: (sent, revision) =>
      shoes.change(async (writer) => {
        const { tx } = writer
        const local = await writer.load(sent.id)
        const entry = await entryOf(tx, sent.id)
        if (!local) {
          // 보내는 동안 이 슈를 지웠으면 방금 저장된 것을 지운다. 기기 기록을 모두 지운 것이면 서버에는 남긴다.
          if (entry?.op === 'delete') await writer.queue(sent.id, 'delete', revision)
          return
        }
        await writer.putOnly({ ...local, revision: Math.max(local.revision, revision) })
        const unchanged = local.title === sent.title && local.status === sent.status && roundsKey(local) === roundsKey(sent)
        if (unchanged && entry?.op === 'put') await deleteEntry(tx, sent.id)
      }),

    finishDelete: (id) =>
      shoes.change(async (writer) => {
        if ((await entryOf(writer.tx, id))?.op === 'delete') await deleteEntry(writer.tx, id)
      }),

    detach: (id) =>
      shoes.change(async (writer) => {
        const local = await writer.load(id)
        if (local) {
          await moveToCopy(writer, local)
          await writer.remove(id)
        }
        await deleteEntry(writer.tx, id)
      }),

    applyRemote: (list, cursor, expected) =>
      shoes.change(async (writer) => {
        const record = await recordOf(writer.tx)
        if (!record || record.cursor !== expected) return false
        for (const value of list) {
          const decoded = decodeSyncShoe(value)
          if (decoded.ok) await applyOne(writer, decoded.value)
        }
        if (cursor !== null) await putRecord(writer.tx, { ...record, cursor })
        return true
      }),

    subscribe: (listener) => shoes.subscribe(listener),
  }
}
