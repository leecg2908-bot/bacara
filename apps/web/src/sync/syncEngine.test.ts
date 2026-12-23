import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import type { Shoe } from '@scoreboard/core'
import { createFakeChannels, createFakeLocks, createManualTimer } from '../state/testing/fakes.ts'
import { createRecorder } from '../state/recorder.ts'
import type { RoundInput } from '../state/types.ts'
import { createWriterLock } from '../state/writerLock.ts'
import { openDb } from '../storage/db.ts'
import { createShoeStore } from '../storage/shoeStore.ts'
import { createSyncStore } from '../storage/syncStore.ts'
import { ApiError } from './apiClient.ts'
import { createFakeServer } from '../testing/fakeSyncServer.ts'
import { createSyncEngine } from './syncEngine.ts'

const INPUTS = { B: 'banker', P: 'player', T: 'tie' } as const
const letters = (shoe: Pick<Shoe, 'rounds'> | null | undefined) => (shoe?.rounds ?? []).map((round) => round.winner.charAt(0).toUpperCase()).join('')

let devices = 0
/** 기기 하나. 저장소, 기록기, 동기화 엔진이 모두 진짜다. */
async function device(server: ReturnType<typeof createFakeServer>, { login = 'me@example.com' as string | null } = {}) {
  const number = ++devices
  const name = `device-${number}`
  const db = await openDb(name, new IDBFactory())
  let sequence = 0
  const newId = () => `${String(number).padStart(8, '0')}-0000-4000-8000-${String(++sequence).padStart(12, '0')}`
  let time = 1_000 * number
  const now = () => ++time
  const locks = createFakeLocks()
  const channels = createFakeChannels()
  const timer = createManualTimer()
  const shoes = createShoeStore({ db, now, newId, undoWindowMs: 8000, createChannel: channels })
  const lock = createWriterLock({ name: 'w', locks, createChannel: channels, schedule: timer.schedule })
  const recorder = createRecorder({ shoes, lock, now, newId })
  await recorder.ready
  const store = createSyncStore({ db, shoes, newId })
  const sync = createSyncEngine({ api: server.api, store, locks, lockName: `${name}:sync`, canAutoSync: () => false, now, schedule: timer.schedule })
  await sync.ready
  if (login) await sync.signIn(login)

  const type = (text: string) => {
    for (const letter of text) {
      const input: RoundInput = { winner: INPUTS[letter as keyof typeof INPUTS], playerPair: false, bankerPair: false }
      expect(recorder.record(input)).toBeNull()
    }
  }
  return {
    shoes,
    recorder,
    store,
    sync,
    timer,
    type,
    async record(text: string) {
      type(text)
      await recorder.settled()
    },
    /** 목록에 보이는 슈의 판. 사본에는 *를 붙인다. */
    list: async () => (await shoes.list()).map((shoe) => letters(shoe) + (shoe.conflictOf ? '*' : '')).sort(),
    board: () => letters(recorder.getSnapshot().shoe),
  }
}

describe('올리기와 받기', () => {
  it('로그인 전에 기록한 슈가 모두 올라가고 다른 기기에서 보인다', async () => {
    const server = createFakeServer()
    const phone = await device(server, { login: null })
    for (const text of ['BPB', 'PPT', 'TB']) {
      await phone.record(text)
      await phone.recorder.startNewShoe()
    }
    expect(server.log).toEqual([])
    await phone.sync.signIn('me@example.com')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['', 'BPB', 'PPT', 'TB'])
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
    expect(phone.sync.getSnapshot().lastSyncedAt).toBeGreaterThan(0)

    const pc = await device(server)
    await pc.sync.syncNow()
    expect(await pc.list()).toEqual(['', 'BPB', 'PPT', 'TB'])
  })

  it('다른 기기에서 기록 중인 슈는 닫힌 슈로 받는다. 내 기록판을 바꾸지 않는다', async () => {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('BP')
    await phone.sync.syncNow()
    await pc.record('T')
    await pc.sync.syncNow()
    expect(pc.board()).toBe('T')
    expect((await pc.shoes.list()).filter((shoe) => shoe.status === 'active')).toHaveLength(1)
    // 받은 슈를 그대로 되돌려 보내지 않는다.
    server.log.length = 0
    await pc.sync.syncNow()
    expect(server.log.filter((line) => !line.startsWith('GET'))).toEqual([])
  })

  it('이어서 기록한 판과 이름이 다른 기기의 슈에 반영된다', async () => {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('BP')
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const [shoe] = await pc.shoes.list()
    await pc.recorder.openShoe(shoe!.id)
    await pc.record('T')
    await pc.shoes.rename(shoe!.id, '3번 테이블')
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(phone.board()).toBe('BPT')
    expect(phone.recorder.getSnapshot().shoe?.title).toBe('3번 테이블')
    expect(await phone.list()).toEqual(['BPT'])
  })

  it('여러 쪽을 나눠 받고, 커서보다 5초 앞에서 다시 받아도 중복되지 않는다', async () => {
    const server = createFakeServer({ pageSize: 3 })
    const phone = await device(server)
    for (let index = 0; index < 8; index += 1) {
      await phone.record('B')
      await phone.recorder.startNewShoe()
    }
    await phone.sync.syncNow()
    const pc = await device(server)
    await pc.sync.syncNow()
    expect(await pc.shoes.list()).toHaveLength(9)
    server.log.length = 0
    await pc.sync.syncNow()
    expect(await pc.shoes.list()).toHaveLength(9)
    // 마지막 행의 시각에서 5초를 뺀 위치부터 묻는다.
    const newest = Math.max(...[...server.rows.values()].map((row) => row.updatedAt))
    expect(server.log[0]).toBe(`GET ${newest - 5000}`)
  })
})

describe('충돌', () => {
  async function shared(text = 'BP') {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record(text)
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const [shoe] = await pc.shoes.list()
    await pc.recorder.openShoe(shoe!.id)
    return { server, phone, pc, id: shoe!.id }
  }

  it('두 기기에서 같은 슈를 고쳐도 판이 하나도 사라지지 않고, 기록하던 화면은 그대로 이어진다', async () => {
    const { server, phone, pc, id } = await shared()
    await pc.record('TT')
    await pc.sync.syncNow()
    await phone.record('BBB')
    await phone.sync.syncNow()
    await phone.recorder.settled()

    expect(await phone.list()).toEqual(['BPBBB*', 'BPTT'])
    const copy = (await phone.shoes.list()).find((shoe) => shoe.conflictOf)
    expect(copy).toMatchObject({ conflictOf: id, status: 'active' })
    expect((await phone.shoes.get(id))?.status).toBe('closed')
    // 기록판은 내 판을 계속 보여 주고 되돌리기도 남는다.
    expect(phone.board()).toBe('BPBBB')
    expect(phone.recorder.getSnapshot().canUndo).toBe(true)
    await phone.record('P')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPBBBP', 'BPTT'])

    await pc.sync.syncNow()
    expect(await pc.list()).toEqual(['BPBBBP', 'BPTT'])
  })

  it('충돌을 처리하는 순간 들어온 판도 사본에 남고 사본이 둘로 늘지 않는다', async () => {
    const { server, phone, pc } = await shared()
    await pc.record('TT')
    await pc.sync.syncNow()
    await phone.record('B')
    // 서버 응답을 받은 직후, 기기에 반영하기 전에 판이 들어온다.
    server.interruptWith((method, when) => {
      if (method !== 'GET' || when !== 'after') return
      server.interruptWith(null)
      phone.type('PP')
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    await phone.sync.syncNow()
    expect(phone.board()).toBe('BPBPP')
    expect(await phone.list()).toEqual(['BPBPP*', 'BPTT'])
    expect(server.visible()).toEqual(['BPBPP', 'BPTT'])
  })

  it('저장하지 않은 판이 있는 동안 받은 판을 덮어쓰지 않는다', async () => {
    const { server, phone, pc } = await shared()
    await pc.record('TT')
    await pc.sync.syncNow()
    // 바뀐 것이 없던 기기가 받는 순간에 판이 들어온다.
    server.interruptWith((method, when) => {
      if (method !== 'GET' || when !== 'after') return
      server.interruptWith(null)
      void Promise.resolve().then(() => phone.type('P'))
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BPP*', 'BPTT'])
    expect(server.visible()).toEqual(['BPP', 'BPTT'])
  })

  it('이름만 다르면 사본을 만들지 않는다', async () => {
    const { server, phone, pc, id } = await shared()
    await pc.shoes.rename(id, 'PC에서 지은 이름')
    await pc.sync.syncNow()
    await phone.shoes.rename(id, '휴대폰에서 지은 이름')
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BP'])
    expect(server.rows.get(id)?.title).toBe('휴대폰에서 지은 이름')
  })
})

describe('응답을 받지 못했을 때', () => {
  const loseNext = (server: ReturnType<typeof createFakeServer>, target: string) =>
    server.interruptWith((method, when) => {
      if (method !== target || when !== 'after') return
      server.interruptWith(null)
      throw new ApiError(0, 'NETWORK')
    })

  it('이미 저장된 슈를 다시 보내도 사본이 생기지 않는다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    loseNext(server, 'PUT')
    await phone.sync.syncNow()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'failed', pendingCount: 1 })
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BP'])
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('그사이 판을 더 넣었어도 사본 없이 이어서 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    loseNext(server, 'PUT')
    await phone.sync.syncNow()
    await phone.record('T')
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BPT'])
    expect(server.visible()).toEqual(['BPT'])
  })

  it('그사이 지웠으면 서버에서도 지운다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    const [shoe] = await phone.shoes.list()
    loseNext(server, 'PUT')
    await phone.sync.syncNow()
    await phone.shoes.hide(shoe!.id)
    await phone.shoes.purge(shoe!.id)
    await phone.sync.syncNow()
    expect(server.visible()).toEqual([])
    expect(await phone.list()).toEqual([])
  })

  it('보내는 동안 바뀐 판은 다음에 다시 보낸다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'after') return
      server.interruptWith(null)
      phone.type('T')
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPT'])
    expect(await phone.list()).toEqual(['BPT'])
  })
})

describe('삭제', () => {
  async function shared() {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('BP')
    await phone.recorder.startNewShoe()
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const shoe = (await phone.shoes.list()).find((item) => item.rounds.length === 2)
    return { server, phone, pc, id: shoe!.id }
  }

  it('되돌리기 시간이 끝난 삭제만 다른 기기에 퍼진다', async () => {
    const { phone, pc, id } = await shared()
    await phone.shoes.hide(id)
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    expect(await pc.list()).toContain('BP')
    await phone.shoes.purge(id)
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    expect(await pc.list()).not.toContain('BP')
  })

  it('한쪽에서 지운 슈를 다른 쪽에서 고쳤으면 고친 기록을 남긴다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.shoes.hide(id)
    await phone.shoes.purge(id)
    await phone.sync.syncNow()
    await pc.recorder.openShoe(id)
    await pc.record('T')
    await pc.sync.syncNow()
    await pc.recorder.settled()
    expect(pc.board()).toBe('BPT')
    expect(server.visible()).toContain('BPT')

    const other = await shared()
    await other.pc.recorder.openShoe(other.id)
    await other.pc.record('T')
    await other.pc.sync.syncNow()
    await other.phone.shoes.hide(other.id)
    await other.phone.shoes.purge(other.id)
    await other.phone.sync.syncNow()
    expect(await other.phone.list()).toContain('BPT')
    expect(other.server.visible()).toContain('BPT')
  })

  it('기록 중인 슈를 다른 기기에서 지워도 기록판은 이어진다', async () => {
    const { phone, pc, id } = await shared()
    await phone.recorder.openShoe(id)
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    await pc.shoes.hide(id)
    await pc.shoes.purge(id)
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(phone.board()).toBe('BP')
  })
})

describe('계정', () => {
  it('로그아웃해도 기기 기록이 남고 더 보내지 않는다. 다시 로그인하면 이어서 보낸다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    await phone.sync.signOut()
    expect(phone.sync.getSnapshot().state).toBe('off')
    await phone.record('T')
    server.log.length = 0
    await phone.sync.syncNow()
    expect(server.log).toEqual([])
    expect(await phone.list()).toEqual(['BPT'])
    await phone.sync.signIn('me@example.com')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPT'])
    expect(await phone.list()).toEqual(['BPT'])
  })

  it('다른 계정으로 로그인하면 처음부터 올린다', async () => {
    const phone = await device(createFakeServer())
    await phone.record('BP')
    await phone.sync.syncNow()
    await phone.sync.signOut()
    await phone.sync.signIn('other@example.com')
    const [entry] = await phone.shoes.list()
    expect(entry?.revision).toBe(0)
    expect(phone.sync.getSnapshot().pendingCount).toBe(1)
  })

  it('로그인이 만료되면 멈추고 알린다. 기록은 계속할 수 있다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    server.interruptWith(() => {
      throw new ApiError(401, 'UNAUTHENTICATED')
    })
    await phone.record('B')
    await phone.sync.syncNow()
    expect(phone.sync.account.getSnapshot()).toEqual({ status: 'expired', email: 'me@example.com' })
    expect(phone.sync.getSnapshot().state).toBe('off')
    await phone.record('P')
    expect(phone.board()).toBe('BP')
    server.interruptWith(null)
    await phone.sync.signIn('me@example.com')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP'])
  })

  it('기기 기록을 지운 뒤 다시 동기화하면 서버 기록이 내려온다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    await phone.recorder.reset(() => phone.shoes.clearAll())
    expect(await phone.list()).toEqual([])
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BP'])
  })
})

describe('드문 경우', () => {
  it('보내는 동안 기기 기록을 지워도 서버 기록은 지우지 않는다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    const originalPut = server.api.putShoe
    server.api.putShoe = async (shoe) => {
      const result = await originalPut(shoe)
      await phone.recorder.reset(() => phone.shoes.clearAll())
      return result
    }
    await phone.sync.syncNow()
    server.api.putShoe = originalPut
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP'])
    expect(await phone.list()).toEqual(['BP'])
  })

  it('여러 쪽을 받는 도중 기기 기록을 지워도 앞쪽 슈가 빠지지 않는다', async () => {
    const server = createFakeServer({ pageSize: 2 })
    const phone = await device(server)
    for (const text of ['B', 'P', 'T', 'BB']) {
      await phone.record(text)
      await phone.recorder.startNewShoe()
    }
    await phone.sync.syncNow()
    const pc = await device(server)
    const originalList = server.api.listShoes
    let calls = 0
    server.api.listShoes = async (cursor) => {
      const page = await originalList(cursor)
      // 첫 쪽을 저장한 뒤, 둘째 쪽을 저장하기 전에 지운다.
      if (++calls === 2) {
        expect(await pc.shoes.list()).not.toEqual([])
        await pc.shoes.clearAll()
      }
      return page
    }
    await pc.sync.syncNow()
    expect(calls).toBeGreaterThan(3)
    expect(await pc.list()).toEqual(['', 'B', 'BB', 'P', 'T'])
  })

  it('서버에서 완전히 지워진 슈를 고치면 새 슈로 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    server.rows.clear()
    await phone.record('T')
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
    expect(server.visible()).toEqual(['BPT'])
    expect((await phone.list()).map((text) => text.replace('*', ''))).toEqual(['BPT'])
    expect(phone.board()).toBe('BPT')
  })

  it('슈 하나가 거절돼도 나머지는 올라가고, 실패는 숨기지 않는다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    for (const text of ['B', 'P', 'T']) {
      await phone.record(text)
      await phone.recorder.startNewShoe()
    }
    const originalPut = server.api.putShoe
    server.api.putShoe = async (shoe) => {
      if (letters(shoe) === 'B') throw new ApiError(400, 'INVALID_SHOE')
      return originalPut(shoe)
    }
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['', 'P', 'T'])
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'failed', pendingCount: 1 })
  })
})

describe('다시 시도', () => {
  it('실패하면 점점 늦게 다시 시도하고, 서버가 정한 시간을 지킨다', async () => {
    const server = createFakeServer()
    const db = await openDb('auto', new IDBFactory())
    const shoes = createShoeStore({ db, now: Date.now, newId: () => crypto.randomUUID(), undoWindowMs: 8000, createChannel: () => null })
    const store = createSyncStore({ db, shoes, newId: () => crypto.randomUUID() })
    const waits: number[] = []
    let next: (() => void) | null = null
    const schedule = (callback: () => void, ms: number) => {
      waits.push(ms)
      next = callback
      return () => (next = null)
    }
    const sync = createSyncEngine({ api: server.api, store, locks: createFakeLocks(), lockName: 's', canAutoSync: () => true, now: Date.now, schedule })
    await sync.ready
    const errors = [new ApiError(0, 'NETWORK'), new ApiError(500, 'INTERNAL'), new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 300_000 })]
    server.interruptWith(() => {
      const error = errors.shift()
      if (error) throw error
    })
    await sync.signIn('me@example.com')
    for (let index = 0; index < 4; index += 1) {
      await vi.waitFor(() => expect(next).not.toBeNull())
      const run = next
      next = null
      ;(run as unknown as () => void)()
    }
    await vi.waitFor(() => expect(sync.getSnapshot().state).toBe('idle'))
    expect(waits.slice(1, 4)).toEqual([5_000, 30_000, 300_000])
  })
})

describe('무작위 시험', () => {
  /** 시드가 같으면 같은 순서로 진행한다. */
  function randomOf(seed: number) {
    let state = seed
    return (limit: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
      return Math.floor((state / 2_147_483_648) * limit)
    }
  }

  it('기기 세 대가 겹쳐 고치고 응답을 잃어도, 모두 맞춘 뒤에는 기록한 판이 하나도 빠지지 않고 목록이 같다', async () => {
    // 넓게 확인할 때: SYNC_SEEDS=60 npx vitest run apps/web/src/sync
    const seeds = Number(process.env.SYNC_SEEDS ?? 8)
    for (let seed = 1; seed <= seeds; seed += 1) {
      const random = randomOf(seed)
      const server = createFakeServer({ pageSize: 2 })
      const group = [await device(server), await device(server), await device(server)]
      const recorded = new Set<string>()
      const type = (target: (typeof group)[number]) => {
        if (target.recorder.record({ winner: (['banker', 'player', 'tie'] as const)[random(3)]!, playerPair: false, bankerPair: false })) return
        recorded.add(target.recorder.getSnapshot().shoe!.rounds.at(-1)!.id)
      }
      for (let step = 0; step < 40; step += 1) {
        const target = group[random(3)]!
        const action = random(10)
        if (action < 4) type(target)
        else if (action === 4) await target.recorder.startNewShoe()
        else if (action === 5) {
          const list = await target.shoes.list()
          if (list.length > 0) await target.recorder.openShoe(list[random(list.length)]!.id)
        } else if (action === 6) {
          const list = await target.shoes.list()
          if (list.length > 0) await target.shoes.rename(list[random(list.length)]!.id, `이름 ${step}`)
        } else {
          let countdown = random(6)
          const mode = random(3)
          server.interruptWith((_method, when) => {
            if (countdown-- > 0) return
            server.interruptWith(null)
            if (mode === 0) type(target)
            else if (mode === 1 || when === 'after') throw new ApiError(0, 'NETWORK')
          })
          await target.sync.syncNow()
          server.interruptWith(null)
        }
      }
      for (let round = 0; round < 3; round += 1) {
        for (const target of group) {
          await target.recorder.settled()
          await target.sync.syncNow()
          await target.recorder.settled()
        }
      }
      const lists = await Promise.all(group.map((target) => target.shoes.list()))
      const summary = lists.map((list) => list.map((shoe) => `${shoe.id}|${shoe.title}|${shoe.rounds.map((item) => item.id).join()}`).sort())
      expect(summary[1], `seed ${seed}`).toEqual(summary[0])
      expect(summary[2], `seed ${seed}`).toEqual(summary[0])
      const kept = new Set(lists[0]!.flatMap((shoe) => shoe.rounds.map((item) => item.id)))
      expect([...recorded].filter((id) => !kept.has(id)), `seed ${seed}`).toEqual([])
      for (const target of group) {
        expect(target.sync.getSnapshot(), `seed ${seed}`).toMatchObject({ state: 'idle', pendingCount: 0 })
        expect((await target.shoes.list()).filter((shoe) => shoe.status === 'active').length).toBeLessThanOrEqual(1)
      }
    }
  }, 120_000)
})
