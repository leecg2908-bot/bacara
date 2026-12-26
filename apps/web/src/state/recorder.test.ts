import { IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb'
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
const T: RoundInput = { winner: 'tie', playerPair: false, bankerPair: false }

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
    /** 목록에 보이는 슈. 최근 것부터 '상태 판' */
    const all = async () => (await shoes.list()).map((shoe) => `${shoe.status} ${shoe.rounds.map((r) => r.winner[0]).join('')}`)
    return { shoes, lock, recorder, rounds, stored, all }
  }
  return { db, tab, timer, clock }
}

/** 저장 공간이 찬 것과 같다. 읽기는 된다. 이름을 주면 그 저장소에 쓰는 것만 실패한다. */
const failSaves = (only: string | null = 'shoes') => {
  const original = IDBObjectStore.prototype.put
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (only === null || this.name === only) throw new DOMException('full', 'QuotaExceededError')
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

  it('인식한 카드를 그 판에만 저장하고, 넘긴 배열을 나중에 바꿔도 기록은 그대로다', async () => {
    const { tab } = await world()
    const { recorder, shoes } = await tab()
    const cards = [4, 1, 5, 2]
    recorder.record({ ...P, cards })
    recorder.record(B)
    cards[0] = 9
    await recorder.settled()
    expect((await shoes.getActive())?.rounds.map((round) => round.cards)).toEqual([[4, 1, 5, 2], undefined])
  })

  it('카드가 든 판은 이어 적어 다시 저장하고 앱을 다시 열어도 그대로다', async () => {
    const { tab } = await world()
    const first = await tab()
    first.recorder.record({ ...P, cards: [4, 1, 5, 2] })
    await first.recorder.settled()
    first.recorder.record({ ...B, cards: [1, 3, 2, 4, 6, 5] })
    await first.recorder.settled()
    const { recorder } = await tab()
    expect(recorder.getSnapshot().shoe?.rounds.map((round) => round.cards)).toEqual([[4, 1, 5, 2], [1, 3, 2, 4, 6, 5]])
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

  it('저장 공간이 찬 채로 열어도 기록하던 슈를 보여 주고, 이어 적은 판은 같은 슈에 붙는다', async () => {
    const { tab } = await world()
    const before = await tab()
    for (const input of [B, P, B]) before.recorder.record(input)
    await before.recorder.settled()
    before.recorder.dispose()
    before.lock.dispose()
    failSaves(null)
    const { recorder, rounds, lock, all } = await tab()
    expect([lock.isWriter(), rounds(), recorder.saveState.getSnapshot()]).toEqual([true, 'bpb', 'failed'])
    recorder.record(T)
    await recorder.settled()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    vi.restoreAllMocks()
    await recorder.retrySave()
    expect(recorder.saveState.getSnapshot()).toBe('saved')
    expect(await all()).toEqual(['active bpbt'])
  })

  it('저장 공간이 찬 채로 열었다가 비우고 다시 시도하면 저장됨이 된다', async () => {
    const { tab } = await world()
    failSaves(null)
    const { recorder } = await tab()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    vi.restoreAllMocks()
    await recorder.retrySave()
    expect(recorder.saveState.getSnapshot()).toBe('saved')
  })

  it('저장 공간이 찬 채로 열었다가 비운 뒤 새 슈를 누르면 한 번에 시작한다', async () => {
    const { tab } = await world()
    const before = await tab()
    before.recorder.record(B)
    await before.recorder.settled()
    before.recorder.dispose()
    before.lock.dispose()
    failSaves(null)
    const { recorder, rounds, all } = await tab()
    // 아직 차 있으면 바뀌지 않고 이유는 저장 실패 알림이 말한다.
    await recorder.startNewShoe()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['b', 'failed'])
    vi.restoreAllMocks()
    await recorder.startNewShoe()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['', 'saved'])
    expect(await all()).toEqual(['active ', 'closed b'])
  })

  it('저장된 슈를 읽지 못한 채 적은 판은 그 슈를 닫지 않고 따로 남긴다', async () => {
    const { tab } = await world()
    const before = await tab()
    before.recorder.record(B)
    await before.recorder.settled()
    before.recorder.dispose()
    before.lock.dispose()
    const broken = vi.spyOn(IDBIndex.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('broken', 'DataError')
    })
    const { recorder, rounds, all } = await tab()
    expect(recorder.record(P)).toBeNull()
    expect(recorder.record(T)).toBeNull()
    await recorder.settled()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['pt', 'failed'])
    broken.mockRestore()
    await recorder.retrySave()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['b', 'saved'])
    expect((await all()).sort()).toEqual(['active b', 'closed pt'])
  })

  it('읽지 못한 동안 적은 판을 옮기는 사이에 다음 판을 적어도 슈가 둘로 늘거나 기록하던 슈가 닫히지 않는다', async () => {
    const { tab } = await world()
    const before = await tab()
    before.recorder.record(B)
    await before.recorder.settled()
    before.recorder.dispose()
    before.lock.dispose()
    const broken = vi.spyOn(IDBIndex.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('broken', 'DataError')
    })
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(P)
    await recorder.settled()
    broken.mockRestore()
    const save = shoes.saveRecorded
    vi.spyOn(shoes, 'saveRecorded').mockImplementationOnce(async (shoe, options) => {
      recorder.record(P)
      return save(shoe, options)
    })
    recorder.record(T)
    await recorder.settled()
    expect(rounds()).toBe('b')
    expect((await all()).sort()).toEqual(['active b', 'closed ptp'])
  })

  it('숨긴 슈가 남은 판을 저장하기 전에 완전히 지워져도 저장 실패로 알리지 않는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    recorder.record(P)
    await recorder.settled()
    const { id } = recorder.getSnapshot().shoe!
    vi.spyOn(shoes, 'saveRecorded').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    recorder.dispatch({ type: 'undo' })
    await recorder.settled()
    const get = shoes.get
    vi.spyOn(shoes, 'get').mockImplementationOnce(async (one) => {
      const stored = await get(one)
      await shoes.purge(id)
      return stored
    })
    const states: string[] = []
    recorder.saveState.subscribe(() => states.push(recorder.saveState.getSnapshot()))
    await shoes.hide(id)
    await recorder.settled()
    expect(rounds()).toBe('')
    expect(states).not.toContain('failed')
    expect(recorder.saveState.getSnapshot()).toBe('saved')
  })

  it('앱을 연 채로 사이트 데이터를 지웠어도 화면의 슈를 이어서 저장한다', async () => {
    const { tab, db } = await world()
    const { recorder, rounds, lock, all } = await tab()
    recorder.record(B)
    recorder.record(P)
    await recorder.settled()
    await transact(db!, ['shoes', 'settings', 'outbox'], 'readwrite', async (tx) => {
      for (const name of ['shoes', 'settings', 'outbox']) await requestResult(tx.objectStore(name).clear())
    })
    recorder.record(T)
    await recorder.settled()
    expect([lock.isWriter(), rounds(), recorder.saveState.getSnapshot()]).toEqual([true, 'bpt', 'saved'])
    expect(await all()).toEqual(['active bpt'])
  })

  it('저장하지 못한 슈를 목록에서 지우면 기록판에서 내려놓고, 되돌리면 저장하지 못한 판까지 돌아온다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(B)
    await recorder.settled()
    failSaves()
    recorder.record(P)
    await recorder.settled()
    vi.restoreAllMocks()
    const shoe = recorder.getSnapshot().shoe!
    await shoes.hide(shoe.id)
    await recorder.settled()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['', 'saved'])
    recorder.record(T)
    await recorder.settled()
    expect(await all()).toEqual(['active t'])
    await shoes.restore(shoe)
    expect(await all()).toEqual(['active t', 'closed bp'])
  })

  it('저장하지 못한 채 지운 슈에 이어 적으면, 그 판이 지운 슈와 함께 사라지지 않게 슈를 다시 보여 준다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(B)
    await recorder.settled()
    failSaves()
    recorder.record(P)
    await recorder.settled()
    vi.restoreAllMocks()
    const { id } = recorder.getSnapshot().shoe!
    // 숨기기는 됐지만 남은 판은 여전히 저장하지 못한다.
    const saveRecorded = vi.spyOn(shoes, 'saveRecorded').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    await shoes.hide(id)
    await until(() => saveRecorded.mock.calls.length > 0)
    await recorder.settled()
    expect([rounds(), recorder.saveState.getSnapshot(), await all()]).toEqual(['bp', 'failed', []])
    saveRecorded.mockRestore()
    recorder.record(T)
    await recorder.settled()
    // 되돌리기 알림이 끝났다.
    await shoes.purge(id)
    await recorder.settled()
    expect([rounds(), await all()]).toEqual(['bpt', ['active bpt']])
  })

  it('목록에서 슈를 숨긴 직후 반영되기 전에 새 판이 들어와도 그 판이 숨긴 슈와 함께 사라지지 않는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(B)
    await recorder.settled()
    const { id } = recorder.getSnapshot().shoe!
    await shoes.hide(id)
    // 숨김 알림을 처리하는 비동기 읽기가 끝나기 전에 자동 인식이나 단축키로 새 판이 들어온다.
    recorder.record(T)
    await recorder.settled()
    await shoes.purge(id)
    await recorder.settled()
    expect([rounds(), await all()]).toEqual(['bt', ['active bt']])
  })

  it('숨김 알림이 남은 판을 저장하는 사이에 들어온 새 판도 숨긴 슈와 함께 사라지지 않는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(B)
    await recorder.settled()
    failSaves()
    recorder.record(P)
    await recorder.settled()
    vi.restoreAllMocks()
    const { id } = recorder.getSnapshot().shoe!
    // 숨김 알림을 받은 기록기가 남은 판을 저장하는 사이에 자동 인식이나 단축키로 새 판이 들어온다.
    const original = shoes.saveRecorded
    vi.spyOn(shoes, 'saveRecorded').mockImplementationOnce(async (shoe, options) => {
      recorder.record(T)
      return original(shoe, options)
    })
    await shoes.hide(id)
    await recorder.settled()
    // 되돌리기 알림이 끝났다. 알림 뒤에 적은 판이 있으므로 슈는 되살아나 있어야 한다.
    await shoes.purge(id)
    await recorder.settled()
    expect([rounds(), await all()]).toEqual(['bpt', ['active bpt']])
  })

  it('다른 곳에서 완전히 지운 슈에 적은 판은 새 슈에 남는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    recorder.record(B)
    recorder.record(P)
    await recorder.settled()
    const { id } = recorder.getSnapshot().shoe!
    // 알림이 오기 전에 이미 적고 있었다.
    const original = shoes.saveRecorded
    vi.spyOn(shoes, 'saveRecorded').mockImplementationOnce(async (shoe, options) => {
      await shoes.discard(id)
      recorder.record(P)
      return original(shoe, options)
    })
    recorder.record(T)
    await recorder.settled()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['tp', 'saved'])
    expect(await all()).toEqual(['active tp'])
    expect(recorder.getSnapshot().shoe?.id).not.toBe(id)
  })

  it('처음 저장하자마자 다른 곳에서 완전히 지운 슈를 다음 판이 되살리지 않는다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds, all } = await tab()
    const original = shoes.saveRecorded
    vi.spyOn(shoes, 'saveRecorded').mockImplementationOnce(async (shoe, options) => {
      const saved = await original(shoe, options)
      recorder.record(P)
      await shoes.discard(shoe.id)
      return saved
    })
    recorder.record(B)
    await recorder.settled()
    expect(rounds()).toBe('p')
    expect(await all()).toEqual(['active p'])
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

  it('권한을 넘기는 동안 토큰이 없으면 새로 만들지 않아, 받는 탭의 저장이 튕기지 않는다', async () => {
    const { tab } = await world()
    // 토큰(settings)을 쓸 수 없는 채로 탭을 열어, 토큰 없이 저장하지 못한 판을 쥔 상태를 만든다.
    const full = failSaves('settings')
    const first = await tab()
    first.recorder.record(B)
    await first.recorder.settled()
    expect(first.recorder.saveState.getSnapshot()).toBe('failed')
    full.mockRestore()
    const take = vi.spyOn(first.shoes, 'takeFence')
    const second = await tab()
    await second.lock.claim()
    await first.recorder.settled()
    await second.recorder.settled()
    // 넘긴 탭은 새 토큰을 만들지 않고 판을 메모리에 남긴다.
    expect(take).not.toHaveBeenCalled()
    expect([first.rounds(), first.recorder.getSnapshot().needsClaim]).toEqual(['b', true])
    // 받은 탭은 튕기지 않고 그대로 기록한다.
    expect(second.lock.isWriter()).toBe(true)
    expect(second.recorder.record(P)).toBeNull()
    await second.recorder.settled()
    expect(await second.stored()).toBe('p')
  })

  it('저장하는 사이에 누른 판까지 저장한 뒤에 권한을 넘긴다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    const original = first.shoes.saveRecorded
    let resume = () => {}
    const gate = new Promise<void>((resolve) => (resume = resolve))
    const slow = vi.spyOn(first.shoes, 'saveRecorded').mockImplementationOnce(async (shoe, options) => {
      await gate
      return original(shoe, options)
    })
    first.recorder.record(B)
    await until(() => slow.mock.calls.length === 1)
    first.recorder.record(P)
    const claim = second.lock.claim()
    await until(() => !first.lock.isWriter())
    resume()
    await claim
    await second.recorder.settled()
    expect(second.rounds()).toBe('bp')
    expect(await second.all()).toEqual(['active bp'])
    expect(first.recorder.saveState.getSnapshot()).toBe('saved')
  })

  it.each([
    ['저장된 슈', 1],
    ['한 번도 저장하지 못한 새 슈', 0],
  ])('저장하지 못한 판을 든 채 권한을 잃었다가 되찾아도, 그사이 바뀐 것이 없으면 사본 없이 이어서 저장한다. %s', async (_, savedCount) => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    const inputs = [B, P]
    for (const input of inputs.slice(0, savedCount)) first.recorder.record(input)
    await first.recorder.settled()
    const full = failSaves()
    for (const input of inputs.slice(savedCount)) first.recorder.record(input)
    await first.recorder.settled()
    await second.lock.claim()
    await second.recorder.settled()
    expect([first.lock.isWriter(), first.recorder.saveState.getSnapshot()]).toEqual([false, 'failed'])
    full.mockRestore()
    await first.lock.claim()
    await first.recorder.settled()
    expect([first.rounds(), first.recorder.saveState.getSnapshot()]).toEqual(['bp', 'saved'])
    expect(await first.all()).toEqual(['active bp'])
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

  it('저장하지 못한 판을 쥔 채 권한을 넘긴 뒤 다른 탭이 이어 적으면, 저장된 판이 더 새것이라고 알린다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    const isOvertaken = () => Boolean(first.recorder.getSnapshot().isOvertaken)
    first.recorder.record(B)
    await first.recorder.settled()
    failSaves()
    first.recorder.record(P)
    await first.recorder.settled()
    await second.lock.claim()
    await second.recorder.settled()
    vi.restoreAllMocks()
    // 아직 아무도 잇지 않았다. 쥔 판은 저장된 판의 다음 판이다.
    expect(isOvertaken()).toBe(false)
    // 권한이 없으면 다시 시도해도 저장하지 못한다.
    await first.recorder.retrySave()
    expect(first.recorder.getSnapshot().needsClaim).toBe(true)
    second.recorder.record(T)
    await until(isOvertaken)
    expect([first.rounds(), await first.stored()]).toEqual(['bp', 'bt'])

    // 저장 공간이 찬 채로 되찾으면 쥔 판을 사본으로 남길 수 없다.
    failSaves(null)
    await first.lock.claim()
    await first.recorder.settled()
    expect([first.lock.isWriter(), isOvertaken()]).toEqual([true, true])
    expect(first.recorder.getSnapshot().needsClaim).toBeFalsy()
    vi.restoreAllMocks()
    await first.recorder.retrySave()
    expect(isOvertaken()).toBe(false)
    expect((await first.all()).sort()).toEqual(['active bp', 'closed bt'])
  })

  it('저장하지 못한 판을 쥔 사이에 다른 탭이 새 슈를 시작해도, 저장된 판이 더 새것이라고 알린다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    first.recorder.record(B)
    await first.recorder.settled()
    failSaves()
    first.recorder.record(P)
    await first.recorder.settled()
    await second.lock.claim()
    await second.recorder.settled()
    vi.restoreAllMocks()
    // 앞 슈의 판은 그대로이고 닫히기만 한다.
    await second.recorder.startNewShoe()
    await until(() => Boolean(first.recorder.getSnapshot().isOvertaken))
    expect((await first.all()).sort()).toEqual(['active ', 'closed b'])
  })

  it('한 번도 저장하지 못한 새 슈를 쥔 채 권한을 넘기면, 지금 기록하는 슈가 아니라고 알린다', async () => {
    const { tab } = await world()
    const first = await tab()
    const second = await tab()
    first.recorder.record(B)
    await first.recorder.settled()
    failSaves()
    await first.recorder.startNewShoe()
    first.recorder.record(P)
    await first.recorder.settled()
    expect(first.recorder.getSnapshot().isOvertaken).toBeFalsy()
    await second.lock.claim()
    await second.recorder.settled()
    expect(first.recorder.getSnapshot()).toMatchObject({ shoe: { rounds: { length: 1 } }, isOvertaken: true })
  })
})

describe('새 슈와 슈 열기', () => {
  it('다시 연 뒤에도 직전 판은 한 번에 되돌린다', async () => {
    const { tab } = await world()
    const before = await tab()
    for (const input of [B, P, T]) before.recorder.record(input)
    await before.recorder.settled()
    before.recorder.dispose()
    before.lock.dispose()
    const { recorder, rounds, stored } = await tab()
    expect(recorder.getSnapshot().canUndo).toBe(true)
    expect(recorder.dispatch({ type: 'undo' })).toBeNull()
    expect([rounds(), recorder.getSnapshot().canUndo]).toEqual(['bp', false])
    await recorder.settled()
    expect(await stored()).toBe('bp')
  })

  it('판이 없는 슈에서 다른 슈를 이어서 기록하면 빈 슈를 목록에 남기지 않는다', async () => {
    const { tab } = await world()
    const { recorder, all } = await tab()
    recorder.record(B)
    const old = recorder.getSnapshot().shoe!.id
    for (let count = 0; count < 2; count++) {
      await recorder.startNewShoe()
      expect(await recorder.openShoe(old)).toBe(true)
    }
    expect(await all()).toEqual(['active b'])
  })

  it.each([
    ['다른 슈를 이어서 기록해도', '판'],
    ['새 슈를 취소해도', '판'],
    ['다른 슈를 이어서 기록해도', '이름'],
  ])('빈 슈에서 %s, 그 순간 동기화가 다른 기기의 %s을 넣었으면 그 슈를 지우지 않는다', async (how, what) => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    const old = recorder.getSnapshot().shoe!.id
    const { undo } = await recorder.startNewShoe()
    const { id } = recorder.getSnapshot().shoe!
    const received = what === '판' ? { rounds: [{ ...T, id: 'r', source: 'manual' as const, recordedAt: 1 }] } : { title: '저녁' }
    const { reopen } = shoes
    vi.spyOn(shoes, 'reopen').mockImplementationOnce(async (target) => {
      await shoes.change(async (writer) => writer.putOnly({ ...(await writer.load(id))!, ...received, revision: 2 }))
      return reopen(target)
    })
    if (how === '새 슈를 취소해도') await undo()
    else await recorder.openShoe(old)
    expect(rounds()).toBe('b')
    expect(await shoes.get(id)).toMatchObject({ ...received, status: 'closed' })
  })

  it('저장하지 못해 새 슈를 되돌리지 못했으면 다시 시도할 때 마저 되돌린다', async () => {
    const { tab } = await world()
    const { recorder, rounds, all } = await tab()
    recorder.record(B)
    recorder.record(P)
    const { undo } = await recorder.startNewShoe()
    failSaves()
    await undo()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['', 'failed'])
    await recorder.retrySave()
    expect(recorder.saveState.getSnapshot()).toBe('failed')
    vi.restoreAllMocks()
    await recorder.retrySave()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['bp', 'saved'])
    expect(await all()).toEqual(['active bp'])
  })

  it('되돌리지 못한 새 슈에 판을 적었으면 다시 시도해도 앞 슈로 바꾸지 않는다', async () => {
    const { tab } = await world()
    const { recorder, rounds } = await tab()
    recorder.record(B)
    const { undo } = await recorder.startNewShoe()
    failSaves()
    await undo()
    recorder.record(P)
    await recorder.settled()
    vi.restoreAllMocks()
    await recorder.retrySave()
    expect([rounds(), recorder.saveState.getSnapshot()]).toEqual(['p', 'saved'])
  })

  it('새 슈를 되돌리기 전에 동기화가 앞 슈를 사본으로 옮겼으면 그 사본을 연다', async () => {
    const { tab } = await world()
    const { recorder, shoes, rounds } = await tab()
    recorder.record(B)
    recorder.record(P)
    const mine = recorder.getSnapshot().shoe!
    const { undo } = await recorder.startNewShoe()
    // 다른 기기의 판이 원래 ID를 차지하고 내 판은 사본이 된다.
    await shoes.change(async (writer) => {
      const stored = (await writer.load(mine.id))!
      await writer.putOnly({ ...stored, id: '00000000-0000-4000-8000-0000000000c0', revision: 0, conflictOf: mine.id })
      await writer.putOnly({ ...stored, revision: 2, rounds: stored.rounds.slice(0, 1) })
    })
    await undo()
    expect(rounds()).toBe('bp')
    expect(recorder.getSnapshot().shoe).toMatchObject({ conflictOf: mine.id, status: 'active' })
  })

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

it('권한을 되찾아 읽는 도중에 다시 뺏겨도 저장하지 못한 판을 버리지 않는다', async () => {
  const { tab, timer } = await world()
  const first = await tab()
  const second = await tab()
  first.recorder.record(P)
  await first.recorder.settled()
  failSaves()
  first.recorder.record(T)
  await first.recorder.settled()
  await second.lock.claim()
  await second.recorder.settled()
  vi.restoreAllMocks()
  second.recorder.record(B)
  await second.recorder.settled()

  // 첫 탭이 자기 슈를 읽는 사이에 둘째 탭이 다시 가져간다.
  const original = first.shoes.get
  let resume = () => {}
  const gate = new Promise<void>((resolve) => (resume = resolve))
  const reading = vi.spyOn(first.shoes, 'get').mockImplementationOnce(async (id) => {
    await gate
    return original(id)
  })
  void first.lock.claim()
  await until(() => reading.mock.calls.length === 1)
  const claim = second.lock.claim()
  await until(() => !first.lock.isWriter())
  timer.fire()
  await claim
  resume()
  await first.recorder.settled()
  expect([first.rounds(), first.recorder.saveState.getSnapshot()]).toEqual(['pt', 'failed'])

  // 다음에 권한을 얻으면 사본으로 남긴다.
  await first.lock.claim()
  await first.recorder.settled()
  expect(first.rounds()).toBe('pb')
  expect((await first.all()).sort()).toEqual(['active pb', 'closed pt'])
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
    const shoe = recorder.getSnapshot().shoe!
    await shoes.hide(shoe.id)
    await until(() => recorder.getSnapshot().shoe === null)
    await shoes.restore(shoe)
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
