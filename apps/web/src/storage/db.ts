// IndexedDB 열기와 트랜잭션 도우미 (DB 설계 6장)
export const DB_VERSION = 1

export type StoreName = 'shoes' | 'settings' | 'calibrations' | 'outbox'

export function openDb(name: string, factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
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
      // 다른 탭의 새 버전이 막히지 않게 닫는다. 이후의 저장은 실패로 드러난다.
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
 * body가 던지면 전체를 취소한다. 커밋이 끝난 뒤에 결과를 돌려준다.
 * body 안에서는 requestResult 말고 다른 것을 기다리지 않는다. 트랜잭션이 먼저 끝난다.
 */
export function transact<T>(
  db: IDBDatabase | null,
  stores: StoreName[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!db) throw new Error('IndexedDB is not available')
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

export const browserChannel: ChannelFactory = (name) =>
  typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(name) as ChannelLike)
