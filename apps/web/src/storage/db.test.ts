import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserChannel, closeDb, openDb, requestResult, transact } from './db.ts'

afterEach(() => vi.unstubAllGlobals())

describe('openDb', () => {
  it('저장소와 색인을 만든다', async () => {
    const db = await openDb('t', new IDBFactory())
    expect([...db.objectStoreNames].sort()).toEqual(['calibrations', 'outbox', 'settings', 'shoes'])
    const tx = db.transaction(['shoes', 'outbox', 'settings', 'calibrations'])
    expect([...tx.objectStore('shoes').indexNames].sort()).toEqual(['startedAt', 'status', 'updatedAt'])
    expect(tx.objectStore('shoes').keyPath).toBe('id')
    expect(tx.objectStore('outbox').keyPath).toBe('shoeId')
    expect(tx.objectStore('settings').keyPath).toBe('key')
    expect(tx.objectStore('calibrations').keyPath).toBe('id')
  })

  it('다른 탭이 더 높은 버전을 열면 연결을 닫는다', async () => {
    const factory = new IDBFactory()
    const db = await openDb('t', factory)
    await new Promise<void>((resolve, reject) => {
      const request = factory.open('t', 2)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('blocked'))
    })
    expect(() => db.transaction('shoes')).toThrow()
  })

  it('IndexedDB가 없으면 거절한다', async () => {
    await expect(openDb('t', undefined)).rejects.toThrow()
  })
})

describe('연결이 끊기면', () => {
  const count = (db: IDBDatabase) => transact(db, ['shoes'], 'readonly', (tx) => requestResult(tx.objectStore('shoes').count()))
  const add = (db: IDBDatabase, id: string) =>
    transact(db, ['shoes'], 'readwrite', async (tx) => void (await requestResult(tx.objectStore('shoes').put({ id }))))

  it('다시 열어 저장하고 읽는다. 여럿이 함께 알아채도 한 번만 연다', async () => {
    const factory = new IDBFactory()
    const db = await openDb('t', factory)
    await add(db, 'a')
    const open = vi.spyOn(factory, 'open')
    db.close()
    await Promise.all([add(db, 'b'), add(db, 'c')])
    expect(await count(db)).toBe(3)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('요청하는 도중에 끊겨도 한 번 더 한다', async () => {
    const db = await openDb('t', new IDBFactory())
    let tried = 0
    await transact(db, ['shoes'], 'readwrite', async (tx) => {
      await requestResult(tx.objectStore('shoes').put({ id: `try-${++tried}` }))
      // 사파리가 저장 프로세스를 끝냈을 때의 오류
      if (tried === 1) throw new DOMException('Connection to Indexed Database server lost.', 'UnknownError')
    })
    expect(tried).toBe(2)
    expect(await count(db)).toBe(1)
  })

  it('다시 열 수 없으면 거절하고, 다음에 다시 열어 본다', async () => {
    const factory = new IDBFactory()
    const db = await openDb('t', factory)
    db.close()
    const open = vi.spyOn(factory, 'open').mockImplementationOnce(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await expect(add(db, 'a')).rejects.toThrow('broken')
    await add(db, 'b')
    expect(open).toHaveBeenCalledTimes(2)
    expect(await count(db)).toBe(1)
  })

  it('공간이 모자란 것처럼 연결과 상관없는 오류에는 다시 열지 않는다', async () => {
    const factory = new IDBFactory()
    const db = await openDb('t', factory)
    const open = vi.spyOn(factory, 'open')
    await expect(transact(db, ['shoes'], 'readonly', () => Promise.reject(new DOMException('full', 'QuotaExceededError')))).rejects.toThrow('full')
    expect(open).not.toHaveBeenCalled()
  })

  it('앱이 닫은 연결은 다시 열지 않는다', async () => {
    const factory = new IDBFactory()
    const db = await openDb('t', factory)
    closeDb(db)
    const open = vi.spyOn(factory, 'open')
    await expect(count(db)).rejects.toThrow()
    expect(open).not.toHaveBeenCalled()
  })
})

it('저장을 막은 브라우저에서 BroadcastChannel이 던져도 알림 없이 이어 간다', () => {
  vi.stubGlobal('BroadcastChannel', class {
    constructor() {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
  })
  expect(browserChannel('x')).toBeNull()
})

describe('transact', () => {
  it('중간에 오류가 나면 모두 취소한다', async () => {
    const db = await openDb('t', new IDBFactory())
    await expect(
      transact(db, ['shoes', 'outbox'], 'readwrite', async (tx) => {
        await requestResult(tx.objectStore('shoes').put({ id: 'a' }))
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    const count = await transact(db, ['shoes'], 'readonly', (tx) => requestResult(tx.objectStore('shoes').count()))
    expect(count).toBe(0)
  })
})
