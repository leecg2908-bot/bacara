import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb, requestResult, transact } from '../storage/db.ts'
import { createShoeStore } from '../storage/shoeStore.ts'
import { createRecorder } from './recorder.ts'
import type { RoundInput } from './types.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from './testing/fakes.ts'
import { createWriterLock } from './writerLock.ts'

afterEach(() => vi.restoreAllMocks())

const B: RoundInput = { winner: 'banker', playerPair: false, bankerPair: false }
const P: RoundInput = { winner: 'player', playerPair: false, bankerPair: false }

async function world(options: { db?: null } = {}) {
  const db = options.db === null ? null : await openDb('t', new IDBFactory())
  const clock = { t: 1000 }
  const locks = createFakeLocks()
  const channels = createFakeChannels()
  const timer = createManualTimer()
  const newId = createIds()
  const tab = async () => {
    const now = () => ++clock.t
    const shoes = createShoeStore({ db, now, newId, undoWindowMs: 8000, createChannel: channels })
    const lock = createWriterLock({ name: 'w', locks, createChannel: channels, schedule: timer.schedule })
    const recorder = createRecorder({ shoes, lock, now, newId })
    await recorder.ready
    const rounds = () => recorder.getSnapshot().shoe?.rounds.map((r) => r.winner[0]).join('') ?? ''
    const stored = async () => (await shoes.getActive())?.rounds.map((r) => r.winner[0]).join('') ?? ''
    return { shoes, lock, recorder, rounds, stored }
  }
  return { db, tab, timer }
}

/** shoes 쓰기만 실패시킨다. */
const failSaves = () => {
  const original = IDBObjectStore.prototype.put
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'shoes') throw new DOMException('full', 'QuotaExceededError')
    return original.apply(this, args)
  })
}

describe('기록', () => {
  it('첫 판에서 슈를 만들고 10번 빨리 불러도 모두 남는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, stored } = await tab()
    expect(recorder.getSnapshot()).toEqual({ status: 'ready', shoe: null, canUndo: false })
    const save = vi.spyOn(shoes, 'saveRecorded')
    for (let i = 0; i < 10; i++) expect(recorder.record(i % 2 ? P : B)).toBeNull()
    const { shoe } = recorder.getSnapshot()
    expect(shoe?.rounds).toHaveLength(10)
    expect(shoe?.id).toBeDefined()
    expect(shoe?.startedAt).toBeGreaterThan(0)
    expect(recorder.saveState.getSnapshot()).toBe('saving')
    await recorder.settled()
    expect(await stored()).toBe('bpbpbpbpbp')
    expect(recorder.saveState.getSnapshot()).toBe('saved')
    expect(save.mock.calls.length).toBe(1)
  })

  it('저장 중에 들어온 판은 최신 상태로 한 번 더 저장한다', async () => {
    const { tab } = await world()
    const { recorder, shoes, stored } = await tab()
    const original = shoes.saveRecorded
    const calls: number[] = []
    let running = 0
    vi.spyOn(shoes, 'saveRecorded').mockImplementation(async (shoe, options) => {
      expect(++running).toBe(1)
      calls.push(shoe.rounds.length)
      if (calls.length === 1) {
        recorder.record(P)
        recorder.record(P)
        expect(recorder.saveState.getSnapshot()).toBe('saving')
      }
      const result = await original(shoe, options)
      running--
      return result
    })
    recorder.record(B)
    await recorder.settled()
    expect(calls).toEqual([1, 3])
    expect(await stored()).toBe('bpp')
    expect(recorder.saveState.getSnapshot()).toBe('saved')
  })

  it('수정, 끼워 넣기, 되돌리기를 저장한다', async () => {
    const { tab } = await world()
    const { recorder, rounds, stored } = await tab()
    recorder.record(B, 'auto')
    const id = recorder.getSnapshot().shoe!.rounds[0]!.id
    expect(recorder.dispatch({ type: 'edit', roundId: id, patch: { winner: 'tie' } })).toBeNull()
    expect(recorder.getSnapshot().shoe!.rounds[0]!.source).toBe('confirmed')
    expect(recorder.insertBefore(id, P)).toBeNull()
    expect(rounds()).toBe('pt')
    expect(recorder.dispatch({ type: 'undo' })).toBeNull()
    expect(recorder.dispatch({ type: 'remove', roundId: 'none' })).toEqual({ reason: 'round-not-found', roundId: 'none' })
    await recorder.settled()
    expect(await stored()).toBe('t')
    expect(recorder.getSnapshot().canUndo).toBe(true)
  })
})

describe('저장 실패', () => {
  it('저장됨이 되지 않고 기록은 남으며 다음 입력에서 다시 저장한다', async () => {
    const { tab } = await world()
    const { recorder, rounds, stored } = await tab()
    const states: string[] = []
    recorder.saveState.subscribe(() => states.push(recorder.saveState.getSnapshot()))
    failSaves()
    recorder.record(B)
    await recorder.settled()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    expect(states).not.toContain('saved')
    expect(rounds()).toBe('b')
    vi.restoreAllMocks()
    recorder.record(P)
    await recorder.settled()
    expect(recorder.saveState.getSnapshot()).toBe('saved')
    expect(await stored()).toBe('bp')
  })

  it('retrySave로 다시 저장한다', async () => {
    const { tab } = await world()
    const { recorder, stored } = await tab()
    failSaves()
    recorder.record(B)
    await recorder.settled()
    await recorder.retrySave()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    vi.restoreAllMocks()
    await recorder.retrySave()
    expect(recorder.saveState.getSnapshot()).toBe('saved')
    expect(await stored()).toBe('b')
  })

  it('DB를 열 수 없어도 메모리에서 기록한다', async () => {
    const { tab } = await world({ db: null })
    const { recorder, rounds } = await tab()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    expect(recorder.record(B)).toBeNull()
    expect(recorder.record(P)).toBeNull()
    await recorder.settled()
    await recorder.retrySave()
    expect(rounds()).toBe('bp')
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    await (await recorder.startNewShoe()).undo()
    expect(rounds()).toBe('bp')
    expect(await recorder.openShoe('x')).toBe(false)
    expect(rounds()).toBe('bp')
  })
})

describe('두 탭', () => {
  it('나중 탭은 읽기 전용이며 저장 알림으로 최신 슈를 본다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    expect(second.recorder.record(B)).toEqual({ reason: 'not-writer' })
    expect(second.recorder.dispatch({ type: 'undo' })).toEqual({ reason: 'not-writer' })
    expect(await second.recorder.openShoe('x')).toBe(false)
    first.recorder.record(B)
    await until(() => second.rounds() === 'b')
    expect(second.recorder.getSnapshot().canUndo).toBe(false)
  })

  it('권한을 넘겨받으면 저장이 끝난 기록을 다시 읽은 뒤 입력을 받는다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    first.recorder.record(B)
    first.recorder.record(P)
    const claim = second.lock.claim()
    await claim
    await second.recorder.settled()
    expect(second.rounds()).toBe('bp')
    expect(first.recorder.record(B)).toEqual({ reason: 'not-writer' })
    expect(second.recorder.record(B)).toBeNull()
    await second.recorder.settled()
    expect(await first.stored()).toBe('bpb')
  })

  it('권한을 뺏긴 옛 탭의 늦은 저장은 새 탭의 기록을 덮지 않는다', async () => {
    const { tab, timer } = await world()
    const first = await tab()
    first.recorder.record(B)
    await first.recorder.settled()
    const second = await tab()

    // 첫 탭의 저장이 멈춘 상태를 만든다.
    const original = first.shoes.saveRecorded
    let resume = () => {}
    const gate = new Promise<void>((resolve) => (resume = resolve))
    const late = vi.spyOn(first.shoes, 'saveRecorded').mockImplementation(async (shoe, options) => {
      await gate
      return original(shoe, options)
    })
    first.recorder.record(B)
    await until(() => late.mock.calls.length === 1)

    const claim = second.lock.claim()
    await until(() => !first.lock.isWriter())
    timer.fire()
    await claim
    await second.recorder.settled()
    second.recorder.record(P)
    await second.recorder.settled()
    resume()
    await first.recorder.settled()

    expect(await second.stored()).toBe('bp')
    expect(first.recorder.saveState.getSnapshot()).toBe('failed')
    expect(first.recorder.record(B)).toEqual({ reason: 'not-writer' })

    // 저장하지 못한 옛 탭의 기록은 다시 권한을 가져올 때 닫힌 사본으로 남긴다.
    late.mockRestore()
    await first.lock.claim()
    await first.recorder.settled()
    expect(first.rounds()).toBe('bp')
    const copies = (await first.shoes.list()).filter((s) => s.conflictOf !== undefined)
    expect(copies.map((s) => [s.status, s.rounds.length])).toEqual([['closed', 2]])
  })
})

describe('새 슈와 슈 열기', () => {
  it('0판이면 현재 슈를 그대로 쓴다', async () => {
    const { tab } = await world()
    const { recorder, shoes } = await tab()
    await (await recorder.startNewShoe()).undo()
    expect(await shoes.list()).toEqual([])
  })

  it('undo는 새 슈를 지우고 이전 슈를 되돌리기 기록까지 다시 연다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    recorder.record(P)
    const previous = recorder.getSnapshot().shoe!.id
    const started = await recorder.startNewShoe()
    expect(rounds()).toBe('')
    expect((await shoes.get(previous))?.status).toBe('closed')
    expect(await shoes.list()).toHaveLength(2)
    await started.undo()
    await started.undo()
    expect(recorder.getSnapshot()).toMatchObject({ canUndo: true, shoe: { id: previous, status: 'active' } })
    expect(await shoes.list()).toHaveLength(1)
    recorder.dispatch({ type: 'undo' })
    expect(rounds()).toBe('b')
  })

  it('새 슈에 판이 있으면 undo해도 그 슈를 닫힌 채 남긴다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    const started = await recorder.startNewShoe()
    recorder.record(P)
    const next = recorder.getSnapshot().shoe!.id
    await started.undo()
    expect(rounds()).toBe('b')
    expect(await shoes.get(next)).toMatchObject({ status: 'closed', rounds: [{ winner: 'player' }] })
  })

  it('전환 중에는 입력을 받지 않는다', async () => {
    const { tab } = await world()
    const { recorder } = await tab()
    recorder.record(B)
    const starting = recorder.startNewShoe()
    expect(recorder.getSnapshot().status).toBe('loading')
    expect(recorder.record(P)).toEqual({ reason: 'loading' })
    await starting
    expect(recorder.getSnapshot().status).toBe('ready')
  })

  it('openShoe는 저장이 끝나지 않은 현재 슈를 먼저 저장한다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(P)
    const old = recorder.getSnapshot().shoe!.id
    await recorder.startNewShoe()
    recorder.record(B)
    const current = recorder.getSnapshot().shoe!.id
    expect(await recorder.openShoe(old)).toBe(true)
    expect(rounds()).toBe('p')
    expect((await shoes.get(current))?.rounds).toHaveLength(1)
    expect(await recorder.openShoe('00000000-0000-4000-8000-999999999999')).toBe(false)
    expect(rounds()).toBe('p')
  })

  it('현재 슈를 저장할 수 없으면 바꾸지 않는다', async () => {
    const { tab } = await world()
    const { recorder, rounds } = await tab()
    recorder.record(P)
    const old = recorder.getSnapshot().shoe!.id
    await recorder.startNewShoe()
    failSaves()
    recorder.record(B)
    expect(await recorder.openShoe(old)).toBe(false)
    await recorder.startNewShoe()
    expect(rounds()).toBe('b')
  })
})

describe('다른 화면의 변경', () => {
  it('이름 변경이 겹쳐도 다음 판 저장으로 되돌아가지 않는다', async () => {
    const { tab } = await world()
    const { recorder, shoes } = await tab()
    recorder.record(B)
    await recorder.settled()
    const id = recorder.getSnapshot().shoe!.id
    const renaming = shoes.rename(id, '3번 테이블')
    recorder.record(P)
    await renaming
    await recorder.settled()
    await until(() => recorder.getSnapshot().shoe?.title === '3번 테이블')
    recorder.record(P)
    await recorder.settled()
    expect(await shoes.get(id)).toMatchObject({ title: '3번 테이블', rounds: { length: 3 } })
    expect(recorder.getSnapshot().canUndo).toBe(true)
  })

  it('숨기면 비우고 되살리면 다시 보여 준다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    await recorder.settled()
    const id = recorder.getSnapshot().shoe!.id
    await shoes.hide(id)
    await until(() => recorder.getSnapshot().shoe === null)
    await shoes.restore(id)
    await until(() => rounds() === 'b')
  })

  it('비우는 동안 진행 중인 저장은 지운 슈를 되살리지 않는다', async () => {
    const { tab, db } = await world()
    const { recorder, shoes } = await tab()
    recorder.record(B)
    await recorder.settled()
    recorder.record(P)
    await recorder.reset(() => shoes.clearAll())
    await recorder.settled()
    expect(recorder.getSnapshot()).toEqual({ status: 'ready', shoe: null, canUndo: false })
    const count = await transact(db!, ['shoes'], 'readonly', (tx) => requestResult(tx.objectStore('shoes').count()))
    expect(count).toBe(0)
  })

  it('지우기에 실패하면 기록을 유지한다', async () => {
    const { tab } = await world()
    const { recorder, rounds } = await tab()
    recorder.record(B)
    await expect(recorder.reset(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(rounds()).toBe('b')
  })
})
