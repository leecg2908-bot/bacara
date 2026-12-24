import { IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Round, Shoe } from '@scoreboard/core'
import { createFakeChannels, createFakeLocks, createIds, until } from '../state/testing/fakes.ts'
import { openDb, requestResult, transact } from './db.ts'
import { createShoeStore, NotWriterError } from './shoeStore.ts'

afterEach(() => vi.restoreAllMocks())

const round = (id: string): Round => ({
  id, winner: 'banker', playerPair: false, bankerPair: false, source: 'manual', recordedAt: 1,
})

async function setup() {
  const db = await openDb('t', new IDBFactory())
  const clock = { t: 1000 }
  const channels = createFakeChannels()
  const newId = createIds()
  const shared = createFakeLocks()
  /** 탭 하나 */
  const make = (locks: typeof shared | undefined = shared) =>
    createShoeStore({ db, now: () => ++clock.t, newId, undoWindowMs: 8000, createChannel: channels, locks })
  const outbox = () =>
    transact(db, ['outbox'], 'readonly', (tx) => requestResult(tx.objectStore('outbox').getAll()))
  const raw = () => transact(db, ['shoes'], 'readonly', (tx) => requestResult(tx.objectStore('shoes').getAll()))
  const put = (value: unknown) =>
    transact(db, ['shoes'], 'readwrite', async (tx) => {
      await requestResult(tx.objectStore('shoes').put(value))
    })
  return { db, clock, store: make(), make, outbox, raw, put }
}

const failPutsTo = (storeName: string) => {
  const original = IDBObjectStore.prototype.put
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === storeName) throw new DOMException('full', 'QuotaExceededError')
    return original.apply(this, args)
  })
}

describe('create, save, close, reopen', () => {
  it('create는 기록 중이던 슈를 닫고 둘 다 outbox에 남긴다', async () => {
    const { store, outbox } = await setup()
    const first = await store.create()
    const second = await store.create()
    expect((await store.get(first.id))?.status).toBe('closed')
    expect((await store.getActive())?.id).toBe(second.id)
    expect((await store.list()).map((s) => s.id)).toEqual([second.id, first.id])
    expect((await outbox()).map((e) => e.shoeId).sort()).toEqual([first.id, second.id].sort())
  })

  it('save는 판과 갱신 시각을 저장하고 outbox는 슈마다 최신 것만 남긴다', async () => {
    const { store, outbox } = await setup()
    const shoe = await store.create()
    const saved = await store.save({ ...shoe, rounds: [round('r1')] })
    expect(saved.updatedAt).toBeGreaterThan(shoe.updatedAt)
    expect((await store.get(shoe.id))?.rounds).toEqual([round('r1')])
    expect(await outbox()).toEqual([{ shoeId: shoe.id, op: 'put', revision: 0, queuedAt: expect.any(Number) }])
  })

  it('save는 이름, 상태, 숨김 표시를 바꾸지 않고 revision을 낮추지 않는다', async () => {
    const { store, put } = await setup()
    const stale = await store.create()
    await put({ ...stale, revision: 3 })
    await store.rename(stale.id, '새 이름')
    await store.close(stale.id)
    await store.hide(stale.id)
    const saved = await store.save({ ...stale, rounds: [round('r1')] })
    expect(saved).toMatchObject({ title: '새 이름', status: 'closed', revision: 3 })
    expect(saved.deletedAt).toBeDefined()
    expect(saved.rounds).toHaveLength(1)
  })

  it('reopen하면 기록 중이던 다른 슈가 닫힌다', async () => {
    const { store } = await setup()
    const first = await store.create()
    const second = await store.create()
    expect((await store.reopen(first.id))?.status).toBe('active')
    expect((await store.get(second.id))?.status).toBe('closed')
    expect((await store.getActive())?.id).toBe(first.id)
  })

  it('없는 슈나 숨긴 슈의 reopen은 아무것도 바꾸지 않는다', async () => {
    const { store } = await setup()
    const first = await store.create()
    const second = await store.create()
    await store.hide(first.id)
    expect(await store.reopen(first.id)).toBeUndefined()
    expect(await store.reopen('00000000-0000-4000-8000-999999999999')).toBeUndefined()
    expect((await store.getActive())?.id).toBe(second.id)
  })

  it('한 번도 저장하지 못한 슈는 이름을 저장했다고 하지 않는다', async () => {
    const { store } = await setup()
    await expect(store.rename('never-saved', '3번 테이블')).rejects.toThrow('not stored')
  })

  it('제목은 공백을 자르고 60 코드 포인트로 제한한다', async () => {
    const { store } = await setup()
    const shoe = await store.create()
    await store.rename(shoe.id, `  ${'🎲'.repeat(70)}  `)
    expect((await store.get(shoe.id))?.title).toBe('🎲'.repeat(60))
  })
})

describe('hide, restore, purge', () => {
  it('hide는 목록에서만 빼고 outbox를 바꾸지 않는다', async () => {
    const { store, outbox, raw } = await setup()
    const shoe = await store.create()
    const before = await outbox()
    const [record] = await raw()
    await store.hide(shoe.id)
    expect(await store.list()).toEqual([])
    expect(await store.getActive()).toBeUndefined()
    expect(await outbox()).toEqual(before)
    const [hidden] = await raw()
    expect(hidden).toEqual({ ...record, deletedAt: expect.any(Number) })
  })

  it('한 번도 저장하지 못한 슈는 숨겼다고 하지 않는다', async () => {
    const { store } = await setup()
    await expect(store.hide('never-saved')).rejects.toThrow('not stored')
  })

  it('숨긴 탭이 닫힌 슈는 되돌리기 시간이 끝난 뒤에만 outbox에 들어간다', async () => {
    const { store, make, outbox, clock, put } = await setup()
    const shoe = await store.create()
    await put({ ...shoe, revision: 2 })
    const closing = make()
    await closing.hide(shoe.id)
    closing.dispose()
    const hiddenAt = clock.t
    clock.t = hiddenAt + 7000
    await store.purgeExpired()
    expect(await outbox()).not.toContainEqual(expect.objectContaining({ op: 'delete' }))
    clock.t = hiddenAt + 8000
    await store.purgeExpired()
    expect(await outbox()).toEqual([expect.objectContaining({ shoeId: shoe.id, op: 'delete', revision: 2 })])
    expect(await store.get(shoe.id)).toBeUndefined()
  })

  it.each([['잠금이 있으면 다른 탭도', true], ['잠금이 없으면 그 탭만은', false]])('되돌릴 수 있는 알림이 떠 있는 동안에는 몇 분이 지나도 정리하지 않는다. %s 안다', async (_, hasLocks) => {
    const { make, clock, outbox, put } = await setup()
    const store = make(hasLocks ? undefined : (null as never))
    const shoe = { ...(await store.create()), revision: 2, rounds: [round('r1')] }
    await put(shoe)
    await store.hide(shoe.id)
    clock.t += 5 * 60_000
    await store.purgeExpired()
    if (hasLocks) await make().purgeExpired()
    expect((await store.get(shoe.id))?.deletedAt).toBeDefined()
    await store.restore(shoe)
    expect((await store.list()).map(({ id, rounds }) => [id, rounds.length])).toEqual([[shoe.id, 1]])
    // 다시 지우고 이번에는 알림이 끝났다.
    await store.hide(shoe.id)
    await store.purge(shoe.id)
    expect(await outbox()).toEqual([expect.objectContaining({ shoeId: shoe.id, op: 'delete', revision: 2 })])
  })

  it('알림이 끝났는데 지우지 못했으면 다음에 정리한다', async () => {
    const { store, clock, put } = await setup()
    const shoe = { ...(await store.create()), revision: 2 }
    await put(shoe)
    await store.hide(shoe.id)
    const failing = failPutsTo('outbox')
    await expect(store.purge(shoe.id)).rejects.toThrow()
    failing.mockRestore()
    clock.t += 8000
    await store.purgeExpired()
    expect(await store.get(shoe.id)).toBeUndefined()
  })

  it('같은 슈를 두 번 숨겨도 되돌리기 잠금이 남지 않아, 지우지 못한 슈를 다른 탭이 정리할 수 있다', async () => {
    const { store, make, clock, put } = await setup()
    const shoe = { ...(await store.create()), revision: 2 }
    await put(shoe)
    await store.hide(shoe.id)
    // 목록이 갱신되기 전에 지우기를 한 번 더 눌렀다. 이미 숨긴 슈라 아무 일도 하지 않는다.
    await store.hide(shoe.id)
    const failing = failPutsTo('outbox')
    await expect(store.purge(shoe.id)).rejects.toThrow()
    failing.mockRestore()
    clock.t += 8000
    await make().purgeExpired()
    expect(await store.get(shoe.id)).toBeUndefined()
  })

  it('숨긴 슈가 없으면 정리할 때 지난 슈를 모두 읽지 않는다. 다른 탭이 숨긴 슈는 정리한다', async () => {
    const { store, make, clock } = await setup()
    const shoe = await store.create()
    await store.purgeExpired()
    const readAll = vi.spyOn(IDBIndex.prototype, 'getAll')
    await store.purgeExpired()
    expect(readAll).not.toHaveBeenCalled()
    const other = make()
    await other.hide(shoe.id)
    other.dispose()
    await store.purgeExpired()
    expect((await store.get(shoe.id))?.deletedAt).toBeDefined()
    clock.t += 8000
    await store.purgeExpired()
    expect(await store.get(shoe.id)).toBeUndefined()
  })

  it('서버에 없는 슈를 purge하면 outbox 항목도 지운다', async () => {
    const { store, outbox, raw } = await setup()
    const shoe = await store.create()
    await store.hide(shoe.id)
    await store.purge(shoe.id)
    expect(await raw()).toEqual([])
    expect(await outbox()).toEqual([])
  })

  it('restore한 슈는 늦게 온 purge에 지워지지 않는다', async () => {
    const { store } = await setup()
    const shoe = await store.create()
    await store.hide(shoe.id)
    await store.restore(shoe)
    await store.purge(shoe.id)
    expect((await store.getActive())?.id).toBe(shoe.id)
  })

  it('되돌리기 전에 잠금을 모르는 다른 탭이 완전히 지웠어도 지우기 전의 판으로 되살린다', async () => {
    const { store, make, clock, outbox, put } = await setup()
    const shoe = { ...(await store.create()), revision: 2, title: '3번 테이블', rounds: [round('r1')] }
    await put(shoe)
    await store.hide(shoe.id)
    clock.t += 8000
    await make(null as never).purgeExpired()
    expect(await store.list()).toEqual([])
    await store.restore(shoe)
    // 서버에는 지웠다고 알렸을 수 있어 새 ID로 올린다.
    const [back, ...others] = await store.list()
    expect(others).toEqual([])
    expect(back).toMatchObject({ title: '3번 테이블', rounds: [round('r1')], revision: 0, status: 'active' })
    expect(back!.id).not.toBe(shoe.id)
    expect((await outbox()).map((entry) => [entry.shoeId, entry.op]).sort()).toEqual([[shoe.id, 'delete'], [back!.id, 'put']].sort())
  })

  it('완전히 지운 사이에 새 슈를 기록하고 있으면 되살린 슈는 닫아 둔다', async () => {
    const { store } = await setup()
    const shoe = await store.create()
    await store.hide(shoe.id)
    await store.purge(shoe.id)
    const next = await store.create()
    await store.restore(shoe)
    expect((await store.getActive())?.id).toBe(next.id)
    expect((await store.list()).map((one) => one.status).sort()).toEqual(['active', 'closed'])
  })

  it('숨긴 기록 중 슈는 새 슈를 만들 때 닫히지만 outbox에는 넣지 않는다', async () => {
    const { store, outbox, raw, put } = await setup()
    const shoe = await store.create()
    await put({ ...shoe, deletedAt: 5 })
    const before = (await outbox()).find((e) => e.shoeId === shoe.id)
    await store.create()
    expect((await raw()).find((s) => s.id === shoe.id)?.status).toBe('closed')
    expect((await outbox()).find((e) => e.shoeId === shoe.id)).toEqual(before)
  })
})

describe('importShoes', () => {
  const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const backup = (n: number, rounds: Round[], patch: Partial<Shoe> = {}): Shoe => ({
    id: id(n), title: '', status: 'closed', rounds, startedAt: n, updatedAt: n, revision: 0, schemaVersion: 1, ...patch,
  })

  it('없는 슈를 닫힌 채로 넣고, 서버에 처음 올리는 슈로 outbox에 남긴다', async () => {
    const { store, outbox } = await setup()
    const mine = await store.create()
    expect(await store.importShoes([backup(1, [round('a')], { title: '저녁', status: 'active', revision: 7 }), backup(2, [round('b')])])).toBe(2)
    expect(await store.get(id(1))).toMatchObject({ title: '저녁', status: 'closed', revision: 0, startedAt: 1, rounds: [round('a')] })
    expect((await store.getActive())?.id).toBe(mine.id)
    expect((await outbox()).find((entry) => entry.shoeId === id(1))).toEqual({ shoeId: id(1), op: 'put', revision: 0, queuedAt: expect.any(Number) })
  })

  it('같은 파일을 다시 넣어도 늘지 않는다', async () => {
    const { store } = await setup()
    const file = [backup(1, [round('a')]), backup(2, [round('b')])]
    await store.importShoes(file)
    expect(await store.importShoes(file)).toBe(0)
    expect(await store.list()).toHaveLength(2)
  })

  it('판이 다르면 기기의 슈는 그대로 두고 사본을 만든다', async () => {
    const { store, put } = await setup()
    const mine = backup(1, [round('a'), round('x')], { title: '내 이름', revision: 3 })
    await put(mine)
    const file = [backup(1, [round('a'), round('b')])]
    expect(await store.importShoes(file)).toBe(1)
    expect(await store.get(id(1))).toEqual(mine)
    const copy = (await store.list()).find((shoe) => shoe.id !== id(1))
    expect(copy).toMatchObject({ conflictOf: id(1), revision: 0, status: 'closed', rounds: [round('a'), round('b')] })
    expect(await store.importShoes(file)).toBe(0)
  })

  it('지우고 되돌리기를 기다리는 슈는 새 ID로 넣어, 지우기가 끝나도 남는다', async () => {
    const { store, put } = await setup()
    await put(backup(1, [round('a')], { revision: 3 }))
    await store.hide(id(1))
    expect(await store.importShoes([backup(1, [round('a')])])).toBe(1)
    await store.purge(id(1))
    const [kept, ...rest] = await store.list()
    expect(rest).toEqual([])
    expect(kept?.id).not.toBe(id(1))
    expect(kept?.rounds).toEqual([round('a')])
  })

  it('아직 서버에 알리지 않은 삭제를 지우지 않는다', async () => {
    const { store, put, outbox } = await setup()
    await put(backup(1, [round('a')], { revision: 3 }))
    await store.hide(id(1))
    await store.purge(id(1))
    await store.importShoes([backup(1, [round('a')])])
    expect((await outbox()).map(({ shoeId, op }) => [shoeId === id(1), op]).sort()).toEqual([[false, 'put'], [true, 'delete']])
  })

  it('이름만 있는 슈가 새 ID로 들어간 뒤 같은 파일을 다시 넣어도 복제되지 않고, 공백 제목은 다듬거나 거른다', async () => {
    const { store, put } = await setup()
    await put(backup(1, [], { title: '저녁', revision: 2 }))
    await store.hide(id(1))
    const file = [backup(1, [], { title: '  저녁  ' }), backup(2, [], { title: '   ' })]
    expect(await store.importShoes(file)).toBe(1)
    expect(await store.importShoes(file)).toBe(0)
    await store.purge(id(1))
    expect(await store.list()).toEqual([expect.objectContaining({ title: '저녁', rounds: [] })])
  })

  it('아직 저장하지 못한 새 활성 슈와 같은 ID가 백업으로 먼저 들어왔어도 기록 중 상태를 잃지 않는다', async () => {
    const { store } = await setup()
    const fence = await store.takeFence()
    await store.importShoes([backup(1, [round('a')])])
    const saved = await store.saveRecorded(
      { ...backup(1, [round('a'), round('b')]), status: 'active' },
      { isNew: true, fence },
    )
    expect(saved).toMatchObject({ status: 'active', conflictOf: id(1), rounds: [round('a'), round('b')] })
    expect((await store.getActive())?.id).toBe(saved?.id)
  })

  it('하나라도 저장하지 못하면 아무것도 넣지 않는다', async () => {
    const { store, outbox } = await setup()
    const bad = backup(2, [round('b'), round('b')])
    await expect(store.importShoes([backup(1, [round('a')]), bad])).rejects.toThrow()
    expect(await store.list()).toEqual([])
    expect(await outbox()).toEqual([])
  })

  it('다른 탭의 목록에도 알린다', async () => {
    const { store, make } = await setup()
    const listener = vi.fn()
    make().subscribe(listener)
    await store.importShoes([backup(1, [round('a')])])
    await until(() => listener.mock.calls.length > 0)
    listener.mockClear()
    await store.importShoes([backup(1, [round('a')])])
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('트랜잭션 실패', () => {
  it.each(['outbox', 'shoes'])('%s 쓰기가 실패하면 shoes와 outbox가 모두 그대로다', async (name) => {
    const { store, outbox, raw } = await setup()
    const shoe = await store.create()
    const shoes = await raw()
    const entries = await outbox()
    failPutsTo(name)
    await expect(store.save({ ...shoe, rounds: [round('r1')] })).rejects.toThrow()
    await expect(store.create()).rejects.toThrow()
    await expect(store.rename(shoe.id, 'x')).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await raw()).toEqual(shoes)
    expect(await outbox()).toEqual(entries)
  })

  it('DB가 없으면 모든 작업이 거절된다', async () => {
    const store = createShoeStore({ db: null, now: () => 1, newId: createIds(), undoWindowMs: 8000 })
    await expect(store.list()).rejects.toThrow()
    await expect(store.create()).rejects.toThrow()
  })
})

describe('깨진 값', () => {
  it('읽을 수 없는 항목은 건너뛰고 나머지를 돌려준다', async () => {
    const { store, put, raw } = await setup()
    const good = await store.create()
    const broken = '00000000-0000-4000-8000-000000000999'
    await put({ id: broken, status: 'active', startedAt: 99999, updatedAt: 1, rounds: 'oops' })
    expect((await store.list()).map((s) => s.id)).toEqual([good.id])
    expect((await store.getActive())?.id).toBe(good.id)
    expect(await store.get(broken)).toBeUndefined()
    await store.create()
    expect(await raw()).toHaveLength(3)
  })

  it('저장 형식에 맞지 않는 슈는 저장하지 않는다', async () => {
    const { store } = await setup()
    const shoe = await store.create()
    await expect(store.save({ ...shoe, rounds: [round('한글 ID')] })).rejects.toThrow()
  })
})

describe('기록 권한 토큰과 recorder용 저장', () => {
  it('새 토큰이 나온 뒤의 옛 토큰 저장은 거절한다', async () => {
    const { store, make } = await setup()
    const shoe = await store.create()
    const old = await store.takeFence()
    await make().takeFence()
    await expect(store.saveRecorded({ ...shoe, rounds: [round('r1')] }, { isNew: false, fence: old })).rejects.toThrow(
      NotWriterError,
    )
    expect((await store.get(shoe.id))?.rounds).toEqual([])
  })

  it('그사이 서버와의 관계를 처음으로 되돌렸으면 옛 번호를 되살리지 않는다', async () => {
    const { store, put, outbox } = await setup()
    const shoe = { ...(await store.create()), revision: 3 }
    await put(shoe)
    const fence = await store.takeFence()
    // 다른 계정으로 로그인했다. 기록기는 아직 옛 번호를 들고 있다.
    await store.change((writer) => writer.detachAll())
    await store.saveRecorded({ ...shoe, rounds: [round('r1')] }, { isNew: false, fence, base: [] })
    expect(await store.get(shoe.id)).toMatchObject({ revision: 0, rounds: [round('r1')] })
    expect(await outbox()).toEqual([expect.objectContaining({ shoeId: shoe.id, op: 'put', revision: 0 })])
  })

  it('지워진 슈를 되살리지 않는다', async () => {
    const { store } = await setup()
    const shoe = await store.create()
    const fence = await store.takeFence()
    await store.clearAll()
    expect(await store.saveRecorded(shoe, { isNew: false, fence })).toBeNull()
    expect(await store.list()).toEqual([])
  })
})

it('기록 중인 슈를 찾을 때 지난 슈를 모두 읽지 않는다', async () => {
  const { store, put } = await setup()
  const old = await store.create()
  await store.close(old.id)
  for (let index = 0; index < 5; index++) await put({ ...old, id: `00000000-0000-4000-9000-00000000000${index}`, status: 'closed' })
  const shoe = await store.create()
  const read = vi.spyOn(IDBIndex.prototype, 'getAll')
  expect((await store.getActive())?.id).toBe(shoe.id)
  expect(read.mock.calls).toEqual([['active']])
})

describe('알림', () => {
  it('이 탭과 다른 탭에 알린다', async () => {
    const { store, make } = await setup()
    const other = make()
    const here = vi.fn()
    const there = vi.fn()
    store.subscribe(here)
    const unsubscribe = other.subscribe(there)
    await store.create()
    expect(here).toHaveBeenCalled()
    await until(() => there.mock.calls.length > 0)
    unsubscribe()
  })

  it('BroadcastChannel이 없어도 같은 탭에는 알린다', async () => {
    const { db } = await setup()
    const store = createShoeStore({
      db, now: () => 1, newId: createIds(), undoWindowMs: 1, createChannel: () => null,
    })
    const listener = vi.fn()
    store.subscribe(listener)
    await store.create()
    expect(listener).toHaveBeenCalledOnce()
  })
})

