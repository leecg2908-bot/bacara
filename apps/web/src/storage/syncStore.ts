// 동기화가 쓰는 기기 저장소. 서버 응답을 반영하는 규칙이 모두 여기에 있다 (TRD 7장, DB 설계 5~6장).
// 두 쪽이 판을 다르게 바꿨으면 합치지 않고 기기 슈를 사본으로 옮긴다. 어느 쪽의 판도 버리지 않는다.
import { decodeSyncShoe, SYNC_FORMAT } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { requestResult, transact } from './db.ts'
import { contentOf, SYNC_KEY } from './shoeStore.ts'
import type { OutboxEntry, RecorderShoeStore, ShoeContent, ShoeWriter, SyncRecord } from './shoeStore.ts'

export type Push = { op: 'put'; shoe: Shoe } | { op: 'delete'; id: string; revision: number }

export interface SyncStore {
  readRecord(): Promise<SyncRecord | null>
  writeRecord(patch: Partial<SyncRecord>): Promise<void>
  /** 로그인한 계정을 정한다. 지난번과 다른 계정이면 모든 슈를 처음 올리는 것으로 되돌린다. */
  setOwner(owner: string, email: string): Promise<void>
  /** 서버 계정이 사라졌을 때. 기기 슈는 남기고 서버와의 관계만 지운다. */
  forget(): Promise<void>
  /** 지우던 탭이 닫혀 아무도 마무리하지 않은 삭제를 보낼 목록에 넣는다. */
  purgeExpired(): Promise<void>
  pendingIds(): Promise<string[]>
  /** 지금 보낼 수 있는 것이 있는지. 되돌리기를 기다리는 슈는 정해진 뒤에 보낸다. */
  canPush(): Promise<boolean>
  /** 보낼 내용을 정하고, 응답을 받지 못했을 때 알아볼 수 있게 무엇을 보냈는지 남긴다. */
  preparePush(id: string): Promise<Push | null>
  /** 번호가 어긋나 서버가 거절했다. 보낸 것이 서버에 닿지 않은 것이 확실하다. */
  refusePut(id: string): Promise<void>
  finishPut(sent: Shoe, revision: number): Promise<void>
  finishDelete(id: string): Promise<void>
  /**
   * 서버가 409와 함께 돌려준 슈를 바로 반영한다. 서버에 원래 슈가 없으면(null) 새 ID로 옮긴다.
   * 그 슈로 충돌을 풀 수 없으면 false. 그대로 다시 보내면 끝없이 거절당한다.
   */
  resolveConflict(id: string, remote: unknown): Promise<boolean>
  /** 서버에 원래 슈가 없거나 받을 수 없을 때. 기기 슈를 새 ID로 옮겨 처음부터 올린다. */
  detach(id: string): Promise<void>
  /**
   * 받은 슈들을 반영하고 커서를 옮긴다. 형식에 맞지 않는 슈는 건너뛴다.
   * held: 지울지 되돌릴지 정해지지 않은 슈가 있어 미뤘다. 다음에 다시 받도록 커서를 그대로 둔다.
   * cleared: 그사이 기기 기록을 지워 커서가 expected와 다르다. 아무것도 하지 않았다.
   */
  applyRemote(shoes: readonly unknown[], cursor: string | null, expected: string | null): Promise<'applied' | 'held' | 'cleared'>
  subscribe(listener: () => void): () => void
}

interface SyncStoreOptions {
  db: IDBDatabase | null
  shoes: Pick<RecorderShoeStore, 'change' | 'purgeExpired' | 'subscribe'>
  newId: () => string
}

const EMPTY: SyncRecord = { owner: '', email: null, expired: false, cursor: null, lastSyncedAt: null }

const isSame = (a: ShoeContent, b: ShoeContent) => a.rounds === b.rounds && a.title === b.title

/** 뒤의 판이 앞의 판을 그대로 두고 이어 쓰기만 한 것인지. 판마다 ID가 있어 우연히 같을 수 없다. */
const onlyGrew = (...rounds: string[]) => rounds.every((key, i) => i === 0 || key.startsWith(rounds[i - 1]!.slice(0, -1)))

/** 어느 쪽의 판을 남길지. 서로 다르게 바꿨으면 both. 어디까지 같았는지 모르면 빈 슈에서 갈라졌다고 본다. */
function pickRounds(mine: string, theirs: string, base = '[]'): 'mine' | 'theirs' | 'both' {
  if (mine === theirs || mine === base) return 'theirs'
  if (theirs === base) return 'mine'
  // 응답을 받지 못한 사이 한쪽이 다른 쪽의 뒤를 이어 기록했다.
  if (onlyGrew(base, mine, theirs)) return 'theirs'
  return onlyGrew(base, theirs, mine) ? 'mine' : 'both'
}

/**
 * 두 쪽이 마지막으로 같았던 내용. 응답을 받지 못한 요청도 서버에 저장됐으면 보낸 것까지는 같다.
 * 저장됐는지 알 수 없으면 보내기 전의 것과 보낸 것을 모두 돌려준다.
 */
function basesOf({ sent, base, revision }: OutboxEntry, remote: Shoe, theirs: ShoeContent): (ShoeContent | undefined)[] {
  if (!sent || sent.isRefused) return [base]
  const hasNewRounds = !onlyGrew(sent.rounds, base?.rounds ?? '[]')
  if (isSame(sent, theirs) || (hasNewRounds && onlyGrew(sent.rounds, theirs.rounds))) return [sent]
  // 저장됐다면 번호가 하나 올랐을 때의 내용은 보낸 것과 같다.
  return remote.revision <= revision + 1 ? [base] : [base, sent]
}

export function createSyncStore({ db, shoes, newId }: SyncStoreOptions): SyncStore {
  const entryOf = (tx: IDBTransaction, id: string): Promise<OutboxEntry | undefined> => requestResult(tx.objectStore('outbox').get(id))
  const putEntry = (tx: IDBTransaction, entry: OutboxEntry) => requestResult(tx.objectStore('outbox').put(entry))
  const deleteEntry = (tx: IDBTransaction, id: string) => requestResult(tx.objectStore('outbox').delete(id))

  async function recordOf(tx: IDBTransaction): Promise<SyncRecord | null> {
    const row = (await requestResult(tx.objectStore('settings').get(SYNC_KEY))) as { value: SyncRecord } | undefined
    return row?.value ?? null
  }
  const putRecord = (tx: IDBTransaction, value: SyncRecord) => requestResult(tx.objectStore('settings').put({ key: SYNC_KEY, value }))

  /** 기기 슈를 새 ID로 옮긴다. 판이 갈라진 충돌이거나 기록 중이던 슈면 원래 ID와의 관계를 남긴다. */
  async function moveToCopy(writer: ShoeWriter, local: Shoe, isConflict = true) {
    // 판도 이름도 없는 빈 슈는 남길 것이 없다.
    if (local.rounds.length === 0 && local.title === '') return
    const conflictOf = isConflict || local.status === 'active' ? local.id : local.conflictOf
    const next: Shoe = { ...local, id: newId(), revision: 0 }
    if (conflictOf !== undefined) next.conflictOf = conflictOf
    else delete next.conflictOf
    await writer.putAndQueue(next)
  }

  /**
   * 받은 슈 하나를 반영한다. 판과 이름을 따로 보고, 한쪽만 바꾼 것은 바꾼 쪽을 따른다. 판을 서로 다르게 바꿨을 때만 사본을 만든다.
   * 지우려고 숨긴 슈라서 아직 정할 수 없으면 그대로 두고 false.
   */
  async function applyOne(writer: ShoeWriter, remote: Shoe): Promise<boolean> {
    const { tx } = writer
    const { id } = remote
    const local = await writer.load(id)
    const entry = await entryOf(tx, id)
    const theirs = contentOf(remote)
    // 서버의 "기록 중"은 다른 기기의 상태다. 이 기기에서 기록 중인 슈만 active로 둔다.
    const received: Shoe = { ...remote, status: 'closed' }

    if (!local) {
      if (entry?.op === 'delete' && remote.deletedAt === undefined) {
        // 마지막으로 같았던 판과 이름 그대로면 다른 기기는 열거나 닫기만 했다. 삭제를 이어 간다. 고친 슈면 되살린다.
        if (basesOf(entry, remote, theirs).every((base) => base && isSame(base, theirs))) {
          await putEntry(tx, { ...entry, revision: remote.revision })
          return true
        }
        if (remote.revision <= entry.revision) return true
      }
      if (entry) await deleteEntry(tx, id)
      if (remote.deletedAt === undefined) await writer.putOnly(received)
      return true
    }
    if (local.revision >= remote.revision) return true

    const mine = contentOf(local)
    const bases = entry ? basesOf(entry, remote, theirs) : [mine]
    const picks = new Set(bases.map((base) => pickRounds(mine.rounds, theirs.rounds, base?.rounds)))
    // 무엇이 기준인지 모르면 어느 쪽이어도 답이 같을 때만 고른다.
    const kept = picks.size === 1 ? [...picks][0]! : 'both'
    const isSplit = kept === 'both'
    const isDeleted = remote.deletedAt !== undefined

    // 지금 반영하면 되돌려도 이 기기의 판이 돌아오지 않는다.
    if (local.deletedAt !== undefined && (isDeleted || isSplit)) return false

    if (isDeleted || isSplit) {
      const isEdited = bases.some((base) => !base || !isSame(mine, base))
      if (isEdited || local.status === 'active') await moveToCopy(writer, local, isSplit)
      await deleteEntry(tx, id)
      if (isDeleted) await writer.remove(id)
      else await writer.putOnly(received)
      return true
    }

    const titles = bases.map((base) => base?.title ?? '')
    // 보낸 이름을 다른 기기에서 지운 것인지, 이름이 올라가지 않은 사이 다른 기기가 열고 닫기만 한 것인지 알 수 없으면 이 기기에서 붙인 이름을 지킨다.
    const hasMyTitle = mine.title !== theirs.title && (!titles.includes(mine.title) || titles.includes(theirs.title))
    const merged: Shoe = {
      ...local,
      rounds: kept === 'mine' ? local.rounds : remote.rounds,
      title: hasMyTitle ? local.title : remote.title,
      updatedAt: kept === 'mine' || hasMyTitle ? local.updatedAt : remote.updatedAt,
      revision: remote.revision,
    }
    // 숨긴 슈를 다른 기기에서 고쳤으면 다시 보여 준다. 이름만 바뀐 것이면 숨긴 채로 둔다.
    if (kept === 'theirs' && theirs.rounds !== mine.rounds) delete merged.deletedAt
    await writer.putOnly(merged)
    if (!entry) return true
    if (isSame(contentOf(merged), theirs)) await deleteEntry(tx, id)
    else await putEntry(tx, { shoeId: id, op: 'put', revision: remote.revision, queuedAt: entry.queuedAt, base: theirs })
    return true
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

    purgeExpired: () => shoes.purgeExpired(),

    pendingIds: () => transact(db, ['outbox'], 'readonly', async (tx) => (await requestResult(tx.objectStore('outbox').getAllKeys())) as string[]),

    canPush: () =>
      transact(db, ['outbox', 'shoes'], 'readonly', async (tx) => {
        for (const id of await requestResult(tx.objectStore('outbox').getAllKeys())) {
          const shoe = (await requestResult(tx.objectStore('shoes').get(id))) as Shoe | undefined
          if (shoe?.deletedAt === undefined) return true
        }
        return false
      }),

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
        await putEntry(writer.tx, { ...entry, sent: contentOf(shoe) })
        return { op: 'put', shoe }
      }),

    refusePut: (id) =>
      shoes.change(async (writer) => {
        const entry = await entryOf(writer.tx, id)
        if (entry?.sent) await putEntry(writer.tx, { ...entry, sent: { ...entry.sent, isRefused: true } })
      }),

    finishPut: (sent, revision) =>
      shoes.change(async (writer) => {
        const { tx } = writer
        const local = await writer.load(sent.id)
        const entry = await entryOf(tx, sent.id)
        const base = contentOf(sent)
        if (!local) {
          // 보내는 동안 이 슈를 지웠으면 방금 저장된 것을 지운다. 기기 기록을 모두 지운 것이면 서버에는 남긴다.
          if (entry?.op === 'delete') await putEntry(tx, { ...entry, revision, base })
          return
        }
        await writer.putOnly({ ...local, revision: Math.max(local.revision, revision) })
        if (entry?.op !== 'put') return
        if (local.status === sent.status && isSame(contentOf(local), base)) await deleteEntry(tx, sent.id)
        // 보내는 동안 더 바꿨다. 서버와 같은 것은 보낸 것까지다.
        else await putEntry(tx, { ...entry, revision, base })
      }),

    finishDelete: (id) =>
      shoes.change(async (writer) => {
        if ((await entryOf(writer.tx, id))?.op === 'delete') await deleteEntry(writer.tx, id)
      }),

    resolveConflict: (id, remote) =>
      shoes.change(async (writer) => {
        const { tx } = writer
        const before = await entryOf(tx, id)
        if (remote === null) {
          const local = await writer.load(id)
          if (local?.deletedAt !== undefined) return true
          if (local) {
            await moveToCopy(writer, local, false)
            await writer.remove(id)
          }
          await deleteEntry(tx, id)
          return true
        }
        const decoded = decodeSyncShoe(remote)
        if (!decoded.ok) return false
        // 숨긴 슈는 지울지 되살릴지 정해질 때까지 보내지 않으므로 더 풀 것이 없다.
        if (!(await applyOne(writer, decoded.value))) return true
        // 서버를 예전 시점으로 복구했으면 기기의 번호가 더 새것이라 바뀌는 것이 없다. 그대로 다시 보내면 또 거절당한다.
        const after = await entryOf(tx, id)
        return !after || after.revision !== before?.revision
      }),

    detach: (id) =>
      shoes.change(async (writer) => {
        const local = await writer.load(id)
        // 그사이 지우려고 숨겼으면 되돌릴지 정해진 뒤에 한다.
        if (local?.deletedAt !== undefined) return
        if (local) {
          await moveToCopy(writer, local, false)
          await writer.remove(id)
        }
        await deleteEntry(writer.tx, id)
      }),

    applyRemote: (list, cursor, expected) =>
      shoes.change(async (writer) => {
        const record = await recordOf(writer.tx)
        if (!record || record.cursor !== expected) return 'cleared'
        let isHeld = false
        let future = record.unsupportedVersion ?? 0
        let skippedFormat = record.skippedFormat
        for (const value of list) {
          const decoded = decodeSyncShoe(value)
          if (decoded.ok) {
            if (!(await applyOne(writer, decoded.value))) isHeld = true
            continue
          }
          // 더 새 앱이 올린 슈는 아직 읽지 못한다. 커서는 그대로 전진하되 버전과 지금 아는 형식을 적어 둔다. 앱이 읽을 수 있게 되면 처음부터 다시 받는다(syncEngine).
          const { code, field } = decoded.error
          if (code === 'unknown-version' && field === 'schemaVersion') future = Math.max(future, (value as { schemaVersion: number }).schemaVersion)
          if (code === 'unknown-version' || code === 'unknown-key') skippedFormat = SYNC_FORMAT
        }
        if (isHeld) return 'held'
        if (cursor !== null) {
          await putRecord(writer.tx, { ...record, cursor, ...(future > 0 && { unsupportedVersion: future }), ...(skippedFormat !== undefined && { skippedFormat }) })
        }
        return 'applied'
      }),

    subscribe: (listener) => shoes.subscribe(listener),
  }
}
