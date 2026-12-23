import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { openDb, requestResult, transact } from './db.ts'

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
