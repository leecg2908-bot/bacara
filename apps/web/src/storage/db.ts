// IndexedDB 열기와 트랜잭션 도우미 (DB 설계 6장)
export const DB_VERSION = 1

export type StoreName = 'shoes' | 'settings' | 'calibrations' | 'outbox'

/** 저장소들은 처음 연 연결을 나눠 쓴다. 그 연결이 끊기면(사파리의 저장 프로세스 종료, 사이트 데이터 삭제) live만 바꾼다. */
interface Link {
  live: IDBDatabase
  open(): Promise<IDBDatabase>
  /** 여럿이 함께 알아채도 한 번만 다시 연다. */
  opening: Promise<void> | null
  isClosed: boolean
}

const links = new WeakMap<IDBDatabase, Link>()

export async function openDb(name: string, factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
  const db = await connect(name, factory)
  links.set(db, { live: db, open: () => connect(name, factory), opening: null, isClosed: false })
  return db
}

/** 앱이 스스로 닫는다. 끊긴 것과 달리 다시 열지 않는다. */
export function closeDb(db: IDBDatabase): void {
  const link = links.get(db)
  if (link) link.isClosed = true
  ;(link?.live ?? db).close()
}

function connect(name: string, factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) throw new Error('IndexedDB is not available')
    const request = factory.open(name, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      const shoes = db.createObjectStore('shoes', { keyPath: 'id' })
      for (const index of ['updatedAt', 'status', 'startedAt']) shoes.createIndex(index, index)
      db.createObjectStore('settings', { keyPath: 'key' })
      db.createObjectStore('calibrations', { keyPath: 'id' })
      db.createObjectStore('outbox', { keyPath: 'shoeId' })
    }
    request.onsuccess = () => {
      const db = request.result
      // 다른 탭의 새 버전이 막히지 않게 닫는다. 다시 열 수 없으므로 이후의 저장은 실패로 드러난다.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 * body가 던지면 전체를 취소한다. 커밋이 끝난 뒤에 결과를 돌려준다. 연결이 끊겼으면 다시 열고 body를 한 번 더 부른다.
 * body 안에서는 requestResult 말고 다른 것을 기다리지 않는다. 트랜잭션이 먼저 끝난다.
 */
export async function transact<T>(
  db: IDBDatabase | null,
  stores: StoreName[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  if (!db) throw new Error('IndexedDB is not available')
  const link = links.get(db)
  const used = link?.live ?? db
  try {
    return await attempt(used, stores, mode, body)
  } catch (error) {
    const name = (error as Error | null)?.name
    if (!link || link.isClosed || (name !== 'InvalidStateError' && name !== 'UnknownError')) throw error
    await reconnect(link, used)
    return attempt(link.live, stores, mode, body)
  }
}

async function reconnect(link: Link, lost: IDBDatabase): Promise<void> {
  if (link.live !== lost) return
  link.opening ??= link
    .open()
    .then((db) => {
      lost.close()
      link.live = db
      if (link.isClosed) db.close()
    })
    .finally(() => (link.opening = null))
  await link.opening
}

function attempt<T>(db: IDBDatabase, stores: StoreName[], mode: IDBTransactionMode, body: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result: T
    let failure: unknown
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('transaction aborted'))
    body(tx).then(
      (value) => {
        result = value
      },
      (error: unknown) => {
        failure = error
        try {
          tx.abort()
        } catch {
          // 이미 취소된 트랜잭션
        }
      },
    )
  })
}

/** BroadcastChannel에서 쓰는 부분만 */
export interface ChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(data: unknown): void
  close(): void
}

export type ChannelFactory = (name: string) => ChannelLike | null

export const browserChannel: ChannelFactory = (name) => {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(name) as ChannelLike)
  } catch {
    // 저장을 막은 파이어폭스는 만드는 것만으로 던진다.
    return null
  }
}
