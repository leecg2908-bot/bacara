import { IDBDatabase, IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { parseShoeExport, shoesToJson, SYNC_FORMAT } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { createFakeChannels, createFakeLocks, createManualTimer } from '../state/testing/fakes.ts'
import { createRecorder } from '../state/recorder.ts'
import type { RoundInput } from '../state/types.ts'
import { createWriterLock } from '../state/writerLock.ts'
import { openDb } from '../storage/db.ts'
import { createShoeStore } from '../storage/shoeStore.ts'
import { createSyncStore } from '../storage/syncStore.ts'
import { ApiError } from './apiClient.ts'
import { shoeOf } from '../testing/fakeServices.ts'
import { createFakeServer } from '../testing/fakeSyncServer.ts'
import { createSyncEngine } from './syncEngine.ts'

const INPUTS = { B: 'banker', P: 'player', T: 'tie' } as const
/** 가짜 서버에서는 이메일이 곧 계정의 ID다. */
const accountOf = (email: string, id = email) => ({ id, email })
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
  const openTab = () => createShoeStore({ db, now, newId, undoWindowMs: 8000, createChannel: channels, locks })
  const shoes = openTab()
  const lock = createWriterLock({ name: 'w', locks, createChannel: channels, schedule: timer.schedule })
  const recorder = createRecorder({ shoes, lock, now, newId })
  await recorder.ready
  const store = createSyncStore({ db, shoes, newId })
  const sync = createSyncEngine({ api: server.api, store, locks, lockName: `${name}:sync`, canAutoSync: () => false, now, schedule: timer.schedule })
  await sync.ready
  if (login) await sync.signIn(accountOf(login))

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
    pass: (ms: number) => void (time += ms),
    /** 다른 탭에서 지우고 되돌리기 알림이 끝나기 전에 그 탭을 닫는다. */
    async hideAndClose(id: string) {
      const tab = openTab()
      await tab.hide(id)
      tab.dispose()
    },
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
    await phone.sync.signIn(accountOf('me@example.com'))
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

describe('더 새 앱이 올린 슈', () => {
  it('읽지 못한 슈는 건너뛰고 버전을 적어 두며, 그 버전을 알게 되면 처음부터 다시 받아 채운다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    // 더 새 앱이 올린 슈(schemaVersion 9)가 서버에 있다.
    const future = {
      id: '99999999-0000-4000-8000-000000000001',
      title: '',
      status: 'closed',
      rounds: { v: 1, rounds: [] },
      startedAt: 1,
      updatedAt: 999_999,
      revision: 1,
      schemaVersion: 9,
    }
    server.rows.set(future.id, future as never)
    const pc = await device(server)
    await pc.sync.syncNow()
    // 동기화는 멈추지 않고 커서는 전진하되, 읽지 못한 버전을 적어 둔다.
    expect(await pc.list()).toEqual(['BP'])
    expect((await pc.store.readRecord())?.unsupportedVersion).toBe(9)
    // 커서가 전진했으니 다시 맞춰도 같은 자리부터 받는다.
    server.log.length = 0
    await pc.sync.syncNow()
    expect(server.log[0]).toBe(`GET ${999_999 - 5000}`)
    expect((await pc.store.readRecord())?.unsupportedVersion).toBe(9)
    // 앱을 업데이트해 그 버전을 알게 됐다. 여기서는 적힌 버전을 지원 범위(1)로 낮추고 서버 슈도 읽히는 형식으로 바꿔 흉내 낸다.
    await pc.store.writeRecord({ unsupportedVersion: 1 })
    server.rows.set(future.id, { ...future, schemaVersion: 1 } as never)
    server.log.length = 0
    await pc.sync.syncNow()
    // 처음부터 다시 받아 건너뛴 슈를 채우고 표시를 지운다.
    expect(server.log[0]).toBe('GET ')
    expect(await pc.list()).toEqual(['', 'BP'])
    expect((await pc.store.readRecord())?.unsupportedVersion).toBeUndefined()
  })

  const wire = { id: 'r1', w: 'B', pp: 0, bp: 0, s: 'm', t: 1 }
  it.each([
    ['판에 모르는 키가', { rounds: { v: 1, rounds: [{ ...wire, next: 1 }] } }],
    ['슈에 모르는 키가', { next: 1 }],
    ['판 묶음에 모르는 버전이', { rounds: { v: 2, rounds: [wire] } }],
    ['슈에 모르는 버전이', { schemaVersion: 9 }],
  ])('%s 있어도 건너뛰고 한 번만 받으며, 아는 형식이 달라지면 처음부터 다시 받아 채운다', async (_, unknown) => {
    const server = createFakeServer()
    const readable = { ...shoeOf('', { id: '99999999-0000-4000-8000-000000000001', status: 'closed', updatedAt: 999_999, revision: 1 }), rounds: { v: 1, rounds: [wire] } }
    server.rows.set(readable.id, { ...readable, ...unknown } as never)
    const pc = await device(server)
    await pc.sync.syncNow()
    expect(await pc.list()).toEqual([])
    // 그 뒤에 올라온 슈를 받아 커서가 5초 넘게 앞서간다.
    const later = { ...readable, id: '99999999-0000-4000-8000-000000000002', updatedAt: 1_999_999, rounds: { v: 1, rounds: [] } }
    server.rows.set(later.id, later as never)
    await pc.sync.syncNow()
    server.log.length = 0
    await pc.sync.syncNow()
    expect(server.log).toEqual([`GET ${1_999_999 - 5000}`])
    expect(await pc.store.readRecord()).toMatchObject({ skippedFormat: SYNC_FORMAT })

    // 앱을 업데이트했다. 적힌 형식을 예전 것으로, 서버 슈를 읽히는 형식으로 바꿔 흉내 낸다.
    await pc.store.writeRecord({ skippedFormat: '예전 앱의 형식' })
    server.rows.set(readable.id, readable as never)
    server.log.length = 0
    await pc.sync.syncNow()
    expect(server.log[0]).toBe('GET ')
    expect(await pc.list()).toEqual(['', 'B'])
    expect((await pc.store.readRecord())?.skippedFormat).toBeUndefined()
  })
})

describe('카드가 든 판', () => {
  const CARDS = [4, 1, 5, 2]
  const HAND: RoundInput = { winner: 'player', playerPair: false, bankerPair: false, cards: CARDS }
  /** 판마다 결과와 카드. 예: 'P4152 B' */
  const hands = (shoe: Pick<Shoe, 'rounds'> | null | undefined) =>
    (shoe?.rounds ?? []).map((round) => letters({ rounds: [round] }) + (round.cards ?? []).join('')).join(' ')
  const listed = async ({ shoes }: Awaited<ReturnType<typeof device>>) => (await shoes.list()).map(hands).sort()
  const board = ({ recorder }: Awaited<ReturnType<typeof device>>) => hands(recorder.getSnapshot().shoe)

  /** 휴대폰에서 카드가 든 판과 없는 판을 적고, 두 기기를 맞춘 뒤 PC에서 그 슈를 연다. */
  async function shared(first: RoundInput = HAND) {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    expect(phone.recorder.record(first)).toBeNull()
    await phone.record('B')
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const [shoe] = await pc.shoes.list()
    await pc.recorder.openShoe(shoe!.id)
    return { server, phone, pc, id: shoe!.id }
  }
  /** 판과 결과는 그대로 두고 첫 판에 카드만 더한다. */
  const addCards = async ({ recorder }: Awaited<ReturnType<typeof device>>) => {
    const [first, ...rest] = recorder.getSnapshot().shoe!.rounds
    expect(recorder.dispatch({ type: 'replaceAll', rounds: [{ ...first!, cards: CARDS }, ...rest] })).toBeNull()
    await recorder.settled()
  }

  it('다른 기기에서 이어 적고 돌아와도, 백업 파일로 새 기기에 옮겨도 그대로다', async () => {
    const { server, phone, pc, id } = await shared()
    expect(server.rows.get(id)?.rounds.rounds.map((round) => round.c)).toEqual([CARDS, undefined])
    expect(board(pc)).toBe('P4152 B')
    await pc.record('T')
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(board(phone)).toBe('P4152 B T')
    expect(await listed(phone)).toEqual(['P4152 B T'])

    const file = parseShoeExport(shoesToJson(await phone.shoes.list()))
    const restored = await device(createFakeServer(), { login: null })
    expect(await restored.shoes.importShoes(file.ok ? file.value : [])).toBe(1)
    expect(await listed(restored)).toEqual(['P4152 B T'])
  })

  it('판을 서로 다르게 바꿔 갈라진 슈와 사본에 모두 남는다', async () => {
    const { server, phone, pc } = await shared()
    await pc.record('T')
    await pc.sync.syncNow()
    await phone.record('P')
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(await listed(phone)).toEqual(['P4152 B P', 'P4152 B T'])
    expect(board(phone)).toBe('P4152 B P')
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    expect(await listed(pc)).toEqual(['P4152 B P', 'P4152 B T'])
    expect(server.visible()).toEqual(['PBP', 'PBT'])
  })

  it('다른 기기의 판을 받는 순간에 판을 적어 사본으로 옮겨도 남는다', async () => {
    const { server, phone, pc } = await shared()
    await pc.record('T')
    await pc.sync.syncNow()
    server.interruptWith((method, when) => {
      if (method !== 'GET' || when !== 'after') return
      server.interruptWith(null)
      void Promise.resolve().then(() => phone.type('P'))
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(await phone.list()).toEqual(['PBP*', 'PBT'])
    expect(await listed(phone)).toEqual(['P4152 B P', 'P4152 B T'])
  })

  it('다른 계정으로 로그인해 처음부터 올려도 남는다', async () => {
    const { server, phone, id } = await shared()
    server.rows.clear()
    await phone.sync.signIn(accountOf('other@example.com'))
    await phone.sync.syncNow()
    expect(server.rows.get(id)?.rounds.rounds.map((round) => round.c)).toEqual([CARDS, undefined])
    expect(await listed(phone)).toEqual(['P4152 B'])
  })

  it('카드만 더한 것도 바뀐 것으로 보고, 다른 기기에서 이름만 바꿨으면 둘 다 남긴다', async () => {
    const { phone, pc, id } = await shared({ ...HAND, cards: undefined })
    await phone.shoes.rename(id, '3번 테이블')
    await phone.sync.syncNow()
    await addCards(pc)
    await pc.sync.syncNow()
    expect(await listed(pc)).toEqual(['P4152 B'])

    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(await phone.shoes.list()).toEqual([expect.objectContaining({ id, title: '3번 테이블' })])
    // 기록판에도 바로 보이고, 이어 적어도 같은 슈에 남는다.
    expect(board(phone)).toBe('P4152 B')
    await phone.record('T')
    expect(await listed(phone)).toEqual(['P4152 B T'])
  })

  it('보내는 동안 카드만 더해도 다음에 다시 보낸다', async () => {
    const { server, phone, id } = await shared({ ...HAND, cards: undefined })
    await phone.record('T')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'before') return
      server.interruptWith(null)
      void addCards(phone)
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    await phone.sync.syncNow()
    expect(server.rows.get(id)?.rounds.rounds[0]?.c).toEqual(CARDS)
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })
})

describe('백업 가져오기', () => {
  async function backedUp() {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BPB')
    await phone.sync.syncNow()
    return { server, phone, file: await phone.shoes.list() }
  }

  it('다른 기기에서 지워 서버에도 삭제가 남은 슈를 되살리고, 다른 기기에도 하나만 보인다', async () => {
    const { server, file } = await backedUp()
    const pc = await device(server)
    await pc.sync.syncNow()
    await pc.shoes.hide(file[0]!.id)
    await pc.shoes.purge(file[0]!.id)
    await pc.sync.syncNow()
    expect(server.visible()).toEqual([])

    expect(await pc.shoes.importShoes(file)).toBe(1)
    await pc.sync.syncNow()
    expect(server.visible()).toEqual(['BPB'])
    // 충돌로 갈라진 것이 아니므로 충돌 사본 표시가 붙지 않는다.
    expect(await pc.list()).toEqual(['BPB'])
    // 서버가 새 ID로 받았어도 같은 파일을 또 넣지 않는다.
    expect(await pc.shoes.importShoes(file)).toBe(0)
    await pc.sync.syncNow()
    expect(await pc.shoes.list()).toHaveLength(1)
    expect(server.visible()).toEqual(['BPB'])
  })

  it('이름만 있고 판이 없는 슈도 서버 삭제 뒤 백업에서 복원하면 사라지지 않고 올라간다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    const empty = await phone.shoes.create()
    await phone.shoes.rename(empty.id, '저녁 예약')
    await phone.sync.syncNow()
    const file = await phone.shoes.list()
    await phone.shoes.hide(empty.id)
    await phone.shoes.purge(empty.id)
    await phone.sync.syncNow()
    phone.pass(10_000)

    expect(await phone.shoes.importShoes(file)).toBe(1)
    await phone.sync.syncNow()
    expect((await phone.shoes.list()).map((shoe) => shoe.title)).toEqual(['저녁 예약'])
    expect([...server.rows.values()].filter((row) => row.deletedAt === undefined).map((row) => row.title)).toEqual(['저녁 예약'])
  })

  it('409로 거절당한 직후 다른 기기가 그 슈를 지워도 백업에서 복원한 슈가 사라지지 않는다', async () => {
    const { server, phone, file } = await backedUp()
    const pc = await device(server)
    await pc.sync.syncNow()
    // 커서를 OVERLAP_MS(5000ms)보다 충분히 앞으로 옮겨 첫 pull에서는 옛 슈가 내려오지 않게 한다.
    await phone.recorder.startNewShoe()
    await phone.record('T')
    await phone.sync.syncNow()
    for (const [key, row] of server.rows) {
      if (key !== file[0]!.id) server.rows.set(key, { ...row, updatedAt: row.updatedAt + 20_000 })
    }
    await pc.sync.syncNow()
    await pc.shoes.change((writer) => writer.remove(file[0]!.id))
    expect(await pc.shoes.importShoes(file)).toBe(1)

    let deleted = false
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'before' || deleted) return
      deleted = true
      // 첫 PUT이 409로 거절되고 그 직후 다른 기기가 삭제한 상황을 만든다.
      const row = server.rows.get(file[0]!.id)!
      server.rows.set(row.id, { ...row, revision: row.revision + 1, updatedAt: 40_000, deletedAt: 40_000 })
      throw new ApiError(409, 'REVISION_CONFLICT')
    })
    await pc.sync.syncNow()
    server.interruptWith(null)
    await pc.sync.syncNow()
    expect(await pc.list()).toContain('BPB')
    expect(server.visible()).toContain('BPB')
  })

  it('커서보다 오래전에 올라간 살아 있는 서버 슈를 가져와도 사본이 둘로 늘지 않는다', async () => {
    const { server, phone, file } = await backedUp()
    const pc = await device(server)
    await pc.sync.syncNow()
    await phone.recorder.startNewShoe()
    await phone.record('T')
    await phone.sync.syncNow()
    for (const [key, row] of server.rows) {
      if (key !== file[0]!.id) server.rows.set(key, { ...row, updatedAt: row.updatedAt + 20_000 })
    }
    await pc.sync.syncNow()
    await pc.shoes.change((writer) => writer.remove(file[0]!.id))

    expect(await pc.shoes.importShoes(file)).toBe(1)
    await pc.sync.syncNow()
    expect((await pc.list()).filter((item) => item.startsWith('BPB'))).toEqual(['BPB'])
    expect(server.visible().filter((item) => item === 'BPB')).toEqual(['BPB'])
  })

  it('저장 한도에 막힌 새 슈가 많이 쌓여 있어도 분당 요청 한도를 쓰지 않고 기존 슈의 수정과 삭제를 먼저 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.recorder.startNewShoe()
    await phone.record('TT')
    await phone.sync.syncNow()
    const existing = await phone.shoes.list()
    const edited = existing.find((item) => letters(item) === 'BP')!
    const removed = existing.find((item) => letters(item) === 'TT')!

    const many = Array.from({ length: 130 }, (_, index) =>
      shoeOf('P', { id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, status: 'closed' }),
    )
    await phone.shoes.importShoes(many)
    await phone.shoes.rename(edited.id, '고친 이름')
    await phone.shoes.hide(removed.id)
    await phone.shoes.purge(removed.id)

    let writes = 0
    const { putShoe, deleteShoe } = server.api
    server.api.putShoe = async (shoe) => {
      if (++writes > 120) throw new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 60_000 })
      if (shoe.revision === 0) throw new ApiError(403, 'SHOE_LIMIT')
      return putShoe(shoe)
    }
    server.api.deleteShoe = async (id, revision) => {
      if (++writes > 120) throw new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 60_000 })
      return deleteShoe(id, revision)
    }
    await phone.sync.syncNow()
    expect(writes).toBe(3)
    expect(server.rows.get(edited.id)?.title).toBe('고친 이름')
    expect(server.rows.get(removed.id)?.deletedAt).toBeDefined()
    expect(phone.sync.getSnapshot().state).toBe('failed')
  })

  it('서버에서 지운 슈 70개를 한꺼번에 복원할 때 분당 한도(120회)에 걸려도 멈추지 않고 다음 차례에 모두 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    for (let index = 0; index < 70; index += 1) {
      await phone.record(index % 2 === 0 ? 'BP' : 'PT')
      if (index < 69) await phone.recorder.startNewShoe()
    }
    await phone.sync.syncNow()
    const file = await phone.shoes.list()
    for (const shoe of file) {
      await phone.shoes.hide(shoe.id)
      await phone.shoes.purge(shoe.id)
    }
    await phone.sync.syncNow()
    await phone.shoes.create()
    await phone.sync.syncNow()

    expect(await phone.shoes.importShoes(file)).toBe(70)
    let left = 120
    server.interruptWith((method, when) => {
      if (method === 'GET' || when !== 'before') return
      if (left === 0) throw new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 60_000 })
      left -= 1
    })
    await phone.sync.syncNow()
    // 1분 한도가 풀린 다음 차례에 나머지가 모두 올라간다.
    left = 120
    phone.timer.fire()
    await phone.sync.syncNow()
    expect(server.visible()).toHaveLength(71)
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('서버에 그대로 있는 슈를 새 기기에서 먼저 가져와도 둘이 되지 않는다', async () => {
    const { server, file } = await backedUp()
    const pc = await device(server)
    expect(await pc.shoes.importShoes(file)).toBe(1)
    await pc.sync.syncNow()
    expect(await pc.list()).toEqual(['BPB'])
    expect(server.visible()).toEqual(['BPB'])
    expect(pc.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('백업한 뒤에 다른 기기에서 이어 적었으면 긴 쪽이 남는다', async () => {
    const { server, phone, file } = await backedUp()
    await phone.record('TT')
    await phone.sync.syncNow()
    const pc = await device(server)
    await pc.shoes.importShoes(file)
    await pc.sync.syncNow()
    expect(await pc.list()).toEqual(['BPBTT'])
    expect(server.visible()).toEqual(['BPBTT'])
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

describe('서버가 돌려준 슈로 충돌을 풀 수 없으면', () => {
  it('서버를 예전 시점으로 복구했어도 이어 적은 판이 올라가고, 끝난 것처럼 되풀이하지 않는다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('B')
    await phone.sync.syncNow()
    const { id } = (await phone.shoes.list())[0]!
    const backup = structuredClone(server.rows.get(id)!)
    for (const next of ['P', 'T']) {
      await phone.record(next)
      await phone.sync.syncNow()
    }
    server.rows.set(id, backup)
    await phone.record('P')
    await phone.sync.syncNow()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
    expect(server.visible()).toContain('BPTP')
    expect(phone.board()).toBe('BPTP')
    server.log.length = 0
    await phone.sync.syncNow()
    expect(server.log.filter((line) => !line.startsWith('GET'))).toEqual([])
  })

  it('서버의 슈가 이 앱이 모르는 새 형식이어도 이어 적은 판이 올라간다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('B')
    await phone.sync.syncNow()
    const { id } = (await phone.shoes.list())[0]!
    server.rows.set(id, { ...server.rows.get(id)!, revision: 2, schemaVersion: 2 } as never)
    await phone.record('P')
    await phone.sync.syncNow()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
    expect(server.visible()).toEqual(['B', 'BP'])
    expect(phone.board()).toBe('BP')
  })
})

describe('다른 기기가 바꾼 슈를 반영하는 사이 어느 순간에 판을 눌러도', () => {
  /** 받기 전, 저장하고 기록판에 옮기는 사이, 다 옮긴 뒤를 지나도록 이벤트 루프를 도는 횟수 */
  const MOMENTS = [2, 5, 9, 14, 17]
  const changes = {
    '판을 더했으면': async (pc: Awaited<ReturnType<typeof device>>, id: string) => {
      await pc.recorder.openShoe(id)
      await pc.record('TT')
    },
    '지웠으면': async (pc: Awaited<ReturnType<typeof device>>, id: string) => {
      await pc.shoes.hide(id)
      await pc.shoes.purge(id)
    },
  }

  it.each([
    ['판을 더했으면', 'B', ['BPTT']],
    ['판을 더했으면', '', ['BPTT']],
    ['지웠으면', 'B', []],
    ['지웠으면', '', []],
  ] as const)('%s 기록판이 그대로 이어지고 판이 사라지지 않는다. 올리지 않은 판: %j', async (change, before, theirs) => {
    for (const moment of MOMENTS) {
      const server = createFakeServer()
      const [phone, pc] = [await device(server), await device(server)]
      await phone.record('BP')
      await phone.sync.syncNow()
      await pc.sync.syncNow()
      await changes[change](pc, (await pc.shoes.list())[0]!.id)
      await pc.sync.syncNow()
      await phone.record(before)

      const syncing = phone.sync.syncNow()
      for (let turn = 0; turn < moment; turn += 1) await new Promise((resolve) => setImmediate(resolve))
      const mine = `${phone.board()}PP`
      phone.type('PP')
      await syncing
      await phone.recorder.settled()
      await phone.sync.syncNow()
      await phone.recorder.settled()

      expect(phone.board(), `${moment}`).toBe(mine)
      // 받은 판까지 보이는 기록판에서 눌렀으면 한 슈로 이어진 것이다.
      const all = mine.startsWith('BPTT') ? [mine] : [mine, ...theirs].sort()
      expect((await phone.list()).map((text) => text.replace('*', '')), `${moment}`).toEqual(all)
      expect(server.visible(), `${moment}`).toEqual(all)
    }
  })
})

describe('이 기기가 바꾸지 않은 것', () => {
  const NAME = '저녁 테이블'
  /** 두 기기가 같은 슈를 갖고 있고, 휴대폰에서 기록 중이다. */
  async function shared() {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('BPB')
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const [shoe] = await pc.shoes.list()
    return { server, phone, pc, id: shoe!.id }
  }
  const titled = async (target: Awaited<ReturnType<typeof device>>) =>
    (await target.shoes.list()).map((shoe) => `${letters(shoe)}${shoe.conflictOf ? '*' : ''} ${shoe.title}`.trim()).sort()

  it('다른 기기의 마지막 판을 아직 받지 못한 채 이어서 기록해도, 그 판까지 보이는 기록판에서 이어진다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.record('TT')
    await phone.sync.syncNow()
    await pc.recorder.openShoe(id)
    expect(pc.board()).toBe('BPB')
    await pc.sync.syncNow()
    await pc.recorder.settled()
    expect(pc.board()).toBe('BPBTT')
    await pc.record('P')
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPBTTP'])
    expect([await titled(pc), await titled(phone)]).toEqual([['BPBTTP'], ['BPBTTP']])
  })

  it('기록 중인 슈에 다른 기기에서 이름을 붙이면 이름과 판이 한 슈에 모인다', async () => {
    const { phone, pc, id } = await shared()
    // 휴대폰은 다음 판을 기록했고, PC는 그 판을 모른 채 이름을 붙였다.
    await pc.shoes.rename(id, NAME)
    await pc.sync.syncNow()
    await phone.record('T')
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(await titled(phone)).toEqual([`BPBT ${NAME}`])
    expect(phone.recorder.getSnapshot()).toMatchObject({ canUndo: true, shoe: { id, title: NAME, status: 'active' } })
    // 이번에는 판이 먼저 올라가고 이름이 나중에 온다.
    await phone.record('T')
    await phone.sync.syncNow()
    await pc.shoes.rename(id, `${NAME} 2`)
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    expect([await titled(pc), await titled(phone)]).toEqual([[`BPBTT ${NAME} 2`], [`BPBTT ${NAME} 2`]])
  })

  it('새 슈를 시작하거나 다시 열기만 한 기기가 다른 기기에서 붙인 이름과 판을 되돌리지 않는다', async () => {
    const { server, phone, pc, id } = await shared()
    await pc.recorder.openShoe(id)
    await pc.record('T')
    await pc.shoes.rename(id, NAME)
    await pc.sync.syncNow()
    await phone.recorder.startNewShoe()
    await phone.sync.syncNow()
    expect(await titled(phone)).toEqual(['', `BPBT ${NAME}`])
    await pc.shoes.rename(id, `${NAME} 2`)
    await pc.sync.syncNow()
    await phone.recorder.openShoe(id)
    await phone.sync.syncNow()
    expect(server.rows.get(id)).toMatchObject({ title: `${NAME} 2` })
    expect(await titled(phone)).toEqual([`BPBT ${NAME} 2`])
  })

  it('보낸 것의 응답만 잃은 사이에 다른 기기에서 붙인 이름도 남는다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.record('T')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'after') return
      server.interruptWith(null)
      throw new ApiError(0, 'NETWORK')
    })
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    await pc.shoes.rename(id, NAME)
    await pc.sync.syncNow()
    await phone.record('P')
    await phone.sync.syncNow()
    expect(await titled(phone)).toEqual([`BPBTP ${NAME}`])
    expect(server.rows.get(id)?.title).toBe(NAME)
  })

  it('보내는 동안 바꾼 이름과 그 뒤 다른 기기가 더한 판이 한 슈에 모인다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.record('T')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'after') return
      server.interruptWith(null)
      void phone.shoes.rename(id, NAME)
    })
    await phone.sync.syncNow()
    expect(phone.sync.getSnapshot().pendingCount).toBe(1)
    await pc.sync.syncNow()
    await pc.recorder.openShoe(id)
    await pc.record('P')
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    expect(await titled(phone)).toEqual([`BPBTP ${NAME}`])
  })

  it('두 기기가 같은 판을 되돌렸으면 갈라진 것이 아니다', async () => {
    const { server, phone, pc, id } = await shared()
    await pc.recorder.openShoe(id)
    for (const target of [phone, pc]) {
      const roundId = target.recorder.getSnapshot().shoe!.rounds.at(-1)!.id
      expect(target.recorder.dispatch({ type: 'remove', roundId })).toBeNull()
      await target.recorder.settled()
    }
    for (const target of [phone, pc, phone]) await target.sync.syncNow()
    expect([await titled(pc), await titled(phone)]).toEqual([['BP'], ['BP']])
    // 한쪽은 되돌리고 다른 쪽은 이어 썼으면 둘 다 남긴다.
    phone.recorder.dispatch({ type: 'remove', roundId: phone.recorder.getSnapshot().shoe!.rounds.at(-1)!.id })
    await phone.recorder.settled()
    await pc.record('T')
    for (const target of [pc, phone, pc]) await target.sync.syncNow()
    expect(server.visible()).toEqual(['B', 'BPT'])
  })

  it('응답을 잃은 사이 다른 기기가 그 뒤를 이어 기록했어도 갈라진 것이 아니다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.record('T')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'after') return
      server.interruptWith(null)
      throw new ApiError(0, 'NETWORK')
    })
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    await pc.recorder.openShoe(id)
    await pc.record('P')
    await pc.sync.syncNow()
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(await titled(phone)).toEqual(['BPBTP'])
    expect(phone.board()).toBe('BPBTP')
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('닫기만 한 슈를 다른 기기에서 지웠으면 되살리지 않는다', async () => {
    const { server, phone, pc, id } = await shared()
    await pc.shoes.hide(id)
    await pc.shoes.purge(id)
    await pc.sync.syncNow()
    await phone.recorder.startNewShoe()
    await phone.sync.syncNow()
    expect(await titled(phone)).toEqual([''])
    expect(server.visible()).toEqual([''])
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

  describe('그사이 다른 기기가 그 슈를 바꿨으면', () => {
    type Device = Awaited<ReturnType<typeof device>>
    /** 휴대폰이 change를 올리다 응답을 잃었다. at이 before면 서버에 닿지도 않았다. */
    async function lost(at: 'before' | 'after', before: string, change: (phone: Device, id: string) => Promise<unknown>) {
      const server = createFakeServer()
      const [phone, pc] = [await device(server), await device(server)]
      await phone.record(before)
      if (before) await phone.sync.syncNow()
      await change(phone, (await phone.shoes.list())[0]?.id ?? '')
      server.interruptWith((method, when) => {
        if (method !== 'PUT' || when !== at) return
        server.interruptWith(null)
        throw new ApiError(0, 'NETWORK')
      })
      await phone.sync.syncNow()
      await pc.sync.syncNow()
      const { id } = (await pc.shoes.list())[0]!
      await pc.recorder.openShoe(id)
      return { server, phone, pc, id }
    }
    const undo = async ({ recorder }: Device) => {
      expect(recorder.dispatch({ type: 'remove', roundId: recorder.getSnapshot().shoe!.rounds.at(-1)!.id })).toBeNull()
      await recorder.settled()
    }

    it.each([
      ['다른 기기가 되돌린 판', 'B', 'P', async (_: Device, pc: Device) => undo(pc), ['B', 'BP*']],
      ['새 슈를 처음 올렸을 때 다른 기기가 되돌린 판', '', 'BPT', async (_: Device, pc: Device) => undo(pc), ['BP', 'BPT*']],
      ['다른 기기가 이어 적은 슈에서 이 기기가 되돌린 판', 'B', 'PT', async (phone: Device, pc: Device) => void (await undo(phone), await pc.record('B')), ['BP*', 'BPTB']],
    ])('%s은 되살아나지 않고, 이 기기의 판은 사본으로 남는다', async (_, before, sent, change, expected) => {
      const { server, phone, pc } = await lost('after', before, (target) => target.record(sent))
      await change(phone, pc)
      for (const target of [pc, phone, pc]) await target.sync.syncNow()
      expect(await phone.list()).toEqual(expected)
      const all = expected.map((text) => text.replace('*', ''))
      expect([server.visible(), await pc.list()]).toEqual([all, all])
    })

    it('새로 올린 빈 슈에 적은 판은 사본 없이 그대로 받는다', async () => {
      const { server, phone, pc } = await lost('after', '', (target) => target.shoes.create())
      await pc.record('BP')
      for (const target of [pc, phone]) await target.sync.syncNow()
      expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
      expect([server.visible(), await phone.list()]).toEqual([['BP'], ['BP']])
    })

    it('이름이 올라갔는지 모르면, 서버의 이름이 그대로여도 이 기기에서 붙인 이름을 지킨다', async () => {
      // 다른 기기는 열었다 닫기만 했다.
      const { server, phone, pc, id } = await lost('before', 'B', (target, shoeId) => target.shoes.rename(shoeId, '3번'))
      await pc.sync.syncNow()
      await pc.recorder.startNewShoe()
      for (const target of [pc, phone, pc]) await target.sync.syncNow()
      expect([server.rows.get(id)?.title, (await phone.shoes.get(id))?.title, (await pc.shoes.get(id))?.title]).toEqual(['3번', '3번', '3번'])

      // 올라간 이름을 다른 기기에서 지웠다. 열었다 닫은 것과 구별할 수 없다.
      const other = await lost('after', 'B', (target, shoeId) => target.shoes.rename(shoeId, '3번'))
      expect((await other.pc.shoes.get(other.id))?.title).toBe('3번')
      await other.pc.shoes.rename(other.id, '')
      for (const target of [other.pc, other.phone, other.pc]) await target.sync.syncNow()
      expect([other.server.rows.get(other.id)?.title, (await other.pc.shoes.get(other.id))?.title, await other.phone.list()]).toEqual(['3번', '3번', ['B']])
    })

    it('올리지 못한 이름은 다른 기기가 판을 여러 번 더 올렸어도 남는다', async () => {
      const { server, phone, pc, id } = await lost('before', 'B', (target, shoeId) => target.shoes.rename(shoeId, '3번'))
      for (const text of ['P', 'T']) {
        await pc.record(text)
        await pc.sync.syncNow()
      }
      for (const target of [phone, pc]) await target.sync.syncNow()
      expect(server.rows.get(id)?.title).toBe('3번')
      expect([await phone.list(), await pc.list()]).toEqual([['BPT'], ['BPT']])
    })
  })

  it('번호가 어긋나 거절된 판은 서버에 닿지 않은 것이 확실하므로, 다른 기기가 이름만 바꿨으면 사본 없이 다시 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('B')
    await phone.sync.syncNow()
    await phone.record('P')
    const [row] = server.rows.values()
    // 받은 뒤 올리기 전에 다른 기기가 두 번 올렸다.
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'before') return
      server.interruptWith(null)
      server.rows.set(row!.id, { ...row!, title: '저녁', revision: row!.revision + 2, updatedAt: row!.updatedAt + 20 })
    })
    await phone.sync.syncNow()
    expect(await phone.list()).toEqual(['BP'])
    expect(server.visible()).toEqual(['BP'])
    expect(server.rows.get(row!.id)?.title).toBe('저녁')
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

  it('다른 기기가 열고 닫기만 한 슈는 그 소식을 받기 전에 지워도 되살아나지 않고, 이름을 바꾼 슈는 되살아난다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.recorder.openShoe(id)
    await phone.sync.syncNow()
    await phone.recorder.startNewShoe()
    await phone.sync.syncNow()
    await pc.shoes.hide(id)
    await pc.shoes.purge(id)
    for (const target of [pc, phone]) await target.sync.syncNow()
    expect([server.visible(), await pc.list(), await phone.list()]).toEqual([[''], [''], ['']])

    const other = await shared()
    await other.phone.shoes.rename(other.id, '저녁')
    await other.phone.sync.syncNow()
    await other.pc.shoes.hide(other.id)
    await other.pc.shoes.purge(other.id)
    for (const target of [other.pc, other.phone]) await target.sync.syncNow()
    expect([other.server.visible(), await other.pc.list(), await other.phone.list()]).toEqual([['', 'BP'], ['', 'BP'], ['', 'BP']])
  })

  it('올린 뒤 응답을 잃고 지웠어도, 그사이 다른 기기에서 이름을 바꿨으면 되살린다', async () => {
    const { server, phone, pc, id } = await shared()
    await phone.recorder.openShoe(id)
    await phone.record('T')
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'after') return
      if (server.visible().includes('BPT')) throw new ApiError(0, 'NETWORK')
    })
    await phone.sync.syncNow()
    server.interruptWith(null)
    await pc.sync.syncNow()
    await pc.shoes.rename(id, '저녁')
    await pc.sync.syncNow()
    await phone.shoes.hide(id)
    await phone.shoes.purge(id)
    await phone.sync.syncNow()
    expect(server.visible()).toContain('BPT')
    expect((await phone.shoes.get(id))?.title).toBe('저녁')
  })

  describe('되돌리기를 기다리는 동안 다른 기기가 바꾼 것을 받아도', () => {
    /** 휴대폰에는 아직 올리지 않은 판이 있는 슈를 지우고, 되돌릴 수 있는 동안 동기화가 돈다. */
    async function hidden(change: (pc: Awaited<ReturnType<typeof device>>, id: string) => Promise<unknown>) {
      const world = await shared()
      const { phone, pc, id } = world
      await change(pc, id)
      await pc.sync.syncNow()
      await phone.recorder.openShoe(id)
      await phone.record('TT')
      await phone.recorder.startNewShoe()
      await phone.shoes.hide(id)
      await phone.sync.syncNow()
      await phone.recorder.settled()
      return world
    }
    const cases: [string, (pc: Awaited<ReturnType<typeof device>>, id: string) => Promise<unknown>, string[], string[]][] = [
      ['이름을 바꿨으면', (pc, id) => pc.shoes.rename(id, '저녁'), ['BPTT'], []],
      ['판을 더했으면', async (pc, id) => void ((await pc.recorder.openShoe(id)) && (await pc.record('P'))), ['BPP', 'BPTT'], ['BPP']],
      ['지웠으면', async (pc, id) => void (await pc.shoes.hide(id), await pc.shoes.purge(id)), ['BPTT'], []],
    ]
    it.each(cases)('%s: 되돌리면 이 기기의 판이 모두 돌아온다', async (_, change, expected) => {
      const { server, phone, pc, id } = await hidden(change)
      expect(await phone.list()).not.toContain('BPTT')
      await phone.shoes.restore((await phone.shoes.get(id))!)
      await phone.sync.syncNow()
      await pc.sync.syncNow()
      expect(server.visible().filter(Boolean)).toEqual(expected)
      expect((await phone.list()).map((text) => text.replace('*', '')).filter(Boolean)).toEqual(expected)
      expect((await pc.list()).filter(Boolean)).toEqual(expected)
    })

    it.each(cases)('%s: 되돌리지 않으면 이 기기에서 지운 것으로 끝난다', async (_, change, __, expected) => {
      const { server, phone, pc, id } = await hidden(change)
      await phone.shoes.purge(id)
      await phone.sync.syncNow()
      await pc.sync.syncNow()
      expect(server.visible().filter(Boolean)).toEqual(expected)
      expect((await phone.list()).filter(Boolean)).toEqual(expected)
      expect((await pc.list()).filter(Boolean)).toEqual(expected)
      expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
    })

    it.each(cases)('%s: 알림을 몇 분 붙잡고 있다가 되돌려도 이 기기의 판이 모두 돌아온다', async (_, change, expected) => {
      const { server, phone, pc, id } = await hidden(change)
      const shoe = (await phone.shoes.get(id))!
      phone.pass(5 * 60_000)
      await phone.sync.syncNow()
      await phone.shoes.restore(shoe)
      for (const target of [phone, pc, phone]) await target.sync.syncNow()
      expect(server.visible().filter(Boolean)).toEqual(expected)
      expect((await phone.list()).map((text) => text.replace('*', '')).filter(Boolean)).toEqual(expected)
    })

    it('기록하던 슈를 지우고 몇 분 뒤에 되돌려도 같은 슈에 이어 적는다', async () => {
      const server = createFakeServer()
      const phone = await device(server)
      await phone.record('BPT')
      await phone.sync.syncNow()
      const shoe = (await phone.shoes.list())[0]!
      await phone.shoes.hide(shoe.id)
      await phone.recorder.settled()
      phone.pass(5 * 60_000)
      await phone.sync.syncNow()
      expect(server.visible()).toEqual(['BPT'])
      await phone.shoes.restore(shoe)
      await phone.recorder.settled()
      await phone.record('B')
      await phone.sync.syncNow()
      expect([phone.board(), server.visible()]).toEqual(['BPTB', ['BPTB']])
      expect((await phone.shoes.list()).map(({ id }) => id)).toEqual([shoe.id])
    })

    it('여러 쪽을 받는 중이었으면 뒤쪽 슈는 그대로 받고, 정해진 뒤에 앞쪽부터 다시 받는다', async () => {
      const server = createFakeServer({ pageSize: 1 })
      const [phone, pc] = [await device(server), await device(server)]
      await phone.record('BP')
      await phone.sync.syncNow()
      await pc.sync.syncNow()
      const [shoe] = await pc.shoes.list()
      await pc.recorder.openShoe(shoe!.id)
      await pc.record('P')
      await pc.sync.syncNow()
      await pc.recorder.startNewShoe()
      await pc.record('BBB')
      await pc.sync.syncNow()
      await phone.record('T')
      await phone.shoes.hide(shoe!.id)
      await phone.sync.syncNow()
      expect(await phone.list()).toEqual(['BBB'])
      await phone.shoes.restore((await phone.shoes.get(shoe!.id))!)
      await phone.sync.syncNow()
      expect((await phone.list()).map((text) => text.replace('*', ''))).toEqual(['BBB', 'BPP', 'BPT'])
    })

    it('올리지 않은 판이 없는 슈에 다른 기기가 판을 더했으면 지우지 않고 다시 보여 준다', async () => {
      const { server, phone, pc, id } = await shared()
      await pc.recorder.openShoe(id)
      await pc.record('T')
      await pc.sync.syncNow()
      await phone.shoes.hide(id)
      await phone.sync.syncNow()
      expect(await phone.list()).toEqual(['', 'BPT'])
      await phone.shoes.purge(id)
      await phone.sync.syncNow()
      expect(server.visible()).toEqual(['', 'BPT'])
    })

    it('올리지 않은 판이 없으면 이름만 따라간다. 되돌려도 다른 기기에서 붙인 이름이 남는다', async () => {
      const { server, phone, pc, id } = await shared()
      await pc.shoes.rename(id, '저녁')
      await pc.sync.syncNow()
      await phone.shoes.hide(id)
      await phone.sync.syncNow()
      expect(await phone.list()).toEqual([''])
      await phone.shoes.restore((await phone.shoes.get(id))!)
      await phone.sync.syncNow()
      expect(server.rows.get(id)?.title).toBe('저녁')
      expect((await phone.shoes.get(id))?.title).toBe('저녁')
    })
  })

  it('비어 있는 기록 중 슈를 다른 기기에서 지우는 순간 누른 판도 남는다', async () => {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('B')
    await phone.recorder.startNewShoe()
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const empty = (await pc.shoes.list()).find((shoe) => shoe.rounds.length === 0)
    await pc.shoes.hide(empty!.id)
    await pc.shoes.purge(empty!.id)
    await pc.sync.syncNow()
    server.interruptWith((method, when) => {
      if (method !== 'GET' || when !== 'after') return
      server.interruptWith(null)
      void Promise.resolve().then(() => phone.type('P'))
    })
    await phone.sync.syncNow()
    await phone.recorder.settled()
    expect(phone.board()).toBe('P')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['B', 'P'])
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
    await phone.sync.signIn(accountOf('me@example.com'))
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPT'])
    expect(await phone.list()).toEqual(['BPT'])
  })

  it('다른 계정으로 로그인하면 처음부터 올린다', async () => {
    const phone = await device(createFakeServer())
    await phone.record('BP')
    await phone.sync.syncNow()
    await phone.sync.signOut()
    await phone.sync.signIn(accountOf('other@example.com'))
    const [entry] = await phone.shoes.list()
    expect(entry?.revision).toBe(0)
    expect(phone.sync.getSnapshot().pendingCount).toBe(1)
  })

  it('이 기기에서 계정을 지운 뒤 다시 가입하면 남겨 둔 슈를 모두 새 계정에 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.recorder.startNewShoe()
    await phone.record('T')
    await phone.sync.syncNow()
    server.rows.clear()
    await phone.sync.forget()
    await phone.sync.signIn(accountOf('me@example.com', '새 계정'))
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP', 'T'])
    expect(await phone.list()).toEqual(['BP', 'T'])
  })

  it('서버에서 계정이 지워진 뒤 같은 이메일로 다시 로그인하면 새 계정에 처음부터 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    // 다른 기기에서 계정을 지웠다. 이 기기는 로그인이 끝난 것만 안다.
    server.rows.clear()
    await phone.sync.expire()
    await phone.sync.signIn(accountOf('me@example.com', '새 계정'))
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP'])
    expect(await phone.list()).toEqual(['BP'])
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('서버를 옛 상태로 되돌려 계정의 ID가 바뀌면, 판 번호가 우연히 같아도 어느 쪽의 판도 덮지 않는다', async () => {
    const server = createFakeServer()
    const [phone, pc] = [await device(server), await device(server)]
    await phone.record('BPB')
    await phone.sync.syncNow()
    await pc.sync.syncNow()
    const [shoe] = await pc.shoes.list()
    const backup = structuredClone([...server.rows])
    await pc.recorder.openShoe(shoe!.id)
    await pc.record('TTT')
    await pc.sync.syncNow()
    server.rows.clear()
    for (const [id, row] of backup) server.rows.set(id, row)
    // 휴대폰이 먼저 다른 판을 올려 PC가 갖고 있는 것과 판 번호가 같아졌다.
    for (const target of [phone, pc]) await target.sync.expire()
    for (const target of [phone, pc]) await target.sync.signIn(accountOf('me@example.com', '되돌린 뒤'))
    await phone.record('PP')
    for (const target of [phone, pc, phone]) await target.sync.syncNow()
    const all = ['BPBPP', 'BPBTTT']
    expect(server.visible()).toEqual(all)
    for (const target of [phone, pc]) expect((await target.list()).map((text) => text.replace('*', ''))).toEqual(all)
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
    await phone.sync.signIn(accountOf('me@example.com'))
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

  it.each([
    ['맞추기 전에', false],
    ['받는 동안', true],
  ])('%s 사이트 데이터가 지워지면, 쿠키가 남아 있어도 서버를 되풀이해 부르지 않고 로그아웃한 것으로 본다', async (_, isReceiving) => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    const wipe = () =>
      phone.shoes.change(async ({ tx }) => {
        for (const name of ['shoes', 'outbox', 'settings']) tx.objectStore(name).clear()
      })
    if (!isReceiving) await wipe()
    server.log.length = 0
    server.interruptWith((_method, when) => {
      if (when === 'before' && server.log.length > 5) throw new ApiError(0, 'NETWORK')
      if (when === 'after' && isReceiving && server.log.length === 1) void wipe()
    })
    await phone.sync.syncNow()
    expect(server.log).toHaveLength(isReceiving ? 1 : 0)
    expect(phone.sync.account.getSnapshot()).toEqual({ status: 'signed-out' })
    expect(phone.sync.getSnapshot().state).toBe('off')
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

  it('계속 거절되는 슈가 있어도, 서버에서 사라진 다른 슈는 새 슈로 올린다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    server.rows.clear()
    await phone.record('T')
    await phone.recorder.startNewShoe()
    await phone.record('P')
    const { putShoe } = server.api
    server.api.putShoe = (shoe) => (letters(shoe) === 'P' ? Promise.reject(new ApiError(413, 'TOO_LARGE')) : putShoe(shoe))
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPT'])
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'failed', pendingCount: 1 })
  })
})

describe('다시 시도', () => {
  it('다른 탭에서 지우다가 그 탭이 닫혔으면, 되돌릴 시간이 지난 뒤 삭제를 마무리한다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    await phone.record('T')
    const [shoe] = await phone.shoes.list()
    await phone.hideAndClose(shoe!.id)
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP'])
    expect(phone.sync.getSnapshot().pendingCount).toBe(1)
    phone.pass(8000)
    await phone.sync.syncNow()
    expect(server.visible()).toEqual([])
    expect(await phone.shoes.get(shoe!.id)).toBeUndefined()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('올릴 것이 없는 슈를 지우다가 그 탭이 닫혔어도, 되돌릴 시간이 지난 뒤에만 삭제를 마무리한다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    const [shoe] = await phone.shoes.list()
    await phone.hideAndClose(shoe!.id)
    phone.pass(7000)
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BP'])
    expect((await phone.shoes.get(shoe!.id))?.deletedAt).toBeDefined()
    phone.pass(1000)
    await phone.sync.syncNow()
    expect(server.visible()).toEqual([])
    expect(await phone.shoes.get(shoe!.id)).toBeUndefined()
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })
  })

  it('저장할 수 있는 수를 넘은 새 슈만 남고, 기록하던 슈는 계속 올라간다', async () => {
    const server = createFakeServer()
    const phone = await device(server)
    await phone.record('BP')
    await phone.sync.syncNow()
    const { putShoe } = server.api
    server.api.putShoe = (shoe) => (shoe.revision === 0 ? Promise.reject(new ApiError(403, 'SHOE_LIMIT')) : putShoe(shoe))
    await phone.record('T')
    const [first] = await phone.shoes.list()
    await phone.recorder.startNewShoe()
    await phone.record('P')
    await phone.sync.syncNow()
    expect(server.visible()).toEqual(['BPT'])
    expect(server.rows.get(first!.id)?.status).toBe('closed')
    expect(phone.sync.getSnapshot()).toMatchObject({ state: 'failed', pendingCount: 1 })
    expect(await phone.list()).toEqual(['BPT', 'P'])
  })

  it('맞추기 시작할 때 저장소를 잠깐 읽지 못했어도 스스로 다시 시도한다', async () => {
    const { server, shoes, sync, waits, isPlanned, runNext } = await scheduled()
    await sync.signIn(accountOf('me@example.com'))
    await shoes.create()
    await sync.syncNow()
    waits.length = 0
    // 사파리는 저장 프로세스가 꺼지면 다시 이을 때까지 읽지 못한다.
    const broken = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new DOMException('Connection to Indexed Database server lost', 'UnknownError')
    })
    await sync.syncNow()
    await sync.syncNow()
    broken.mockRestore()
    expect(waits).toEqual([5000, 30_000])
    expect(isPlanned()).toBe(true)
    server.log.length = 0
    await runNext()
    await vi.waitFor(() => expect(server.log).not.toEqual([]))
  })

  it('되돌리기를 기다리는 슈만 남았으면 2초마다 헛되이 맞추지 않고, 정해지면 바로 올린다', async () => {
    const { server, shoes, sync, waits } = await scheduled()
    await sync.signIn(accountOf('me@example.com'))
    const shoe = await shoes.create()
    await shoes.hide(shoe.id)
    await sync.syncNow()
    await vi.waitFor(() => expect(sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(waits.at(-1)).toBe(60_000)
    expect(server.visible()).toEqual([])
    await shoes.restore(shoe)
    await vi.waitFor(() => expect(waits.at(-1)).toBe(2000))
    await sync.syncNow()
    expect(server.visible()).toEqual([''])
  })

  /** 예약한 일을 시험이 직접 부르는 기기 */
  async function scheduled() {
    const server = createFakeServer()
    const db = await openDb('auto', new IDBFactory())
    const newId = () => crypto.randomUUID()
    const locks = createFakeLocks()
    const shoes = createShoeStore({ db, now: Date.now, newId, undoWindowMs: 8000, createChannel: () => null, locks })
    const store = createSyncStore({ db, shoes, newId })
    const waits: number[] = []
    let next: (() => void) | null = null
    const schedule = (callback: () => void, ms: number) => {
      waits.push(ms)
      next = callback
      return () => (next = null)
    }
    const sync = createSyncEngine({ api: server.api, store, locks, lockName: 's', canAutoSync: () => true, now: Date.now, schedule })
    await sync.ready
    return {
      server,
      shoes,
      sync,
      waits,
      isPlanned: () => next !== null,
      async runNext() {
        await vi.waitFor(() => expect(next).not.toBeNull())
        const run = next
        next = null
        ;(run as unknown as () => void)()
      },
    }
  }

  it('한꺼번에 많이 올려 서버의 분당 한도에 닿으면, 실패로 알리지 않고 정해진 만큼 기다렸다가 이어서 올린다', async () => {
    const { server, shoes, sync, waits, isPlanned, runNext } = await scheduled()
    for (let index = 0; index < 5; index += 1) await shoes.save(shoeOf('BP', { id: crypto.randomUUID(), status: 'closed' }))
    let left = 2
    server.interruptWith((method, when) => {
      if (method !== 'PUT' || when !== 'before') return
      if (left === 0) throw new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 47_000 })
      left -= 1
    })
    await sync.signIn(accountOf('me@example.com'))
    const states = new Set<string>()
    sync.subscribe(() => states.add(sync.getSnapshot().state))
    for (const remaining of [3, 1]) {
      waits.length = 0
      await runNext()
      await vi.waitFor(() => expect(waits).toEqual([47_000]))
      await vi.waitFor(() => expect(sync.getSnapshot()).toMatchObject({ state: 'syncing', pendingCount: remaining }))
      // 화면을 다시 보거나 슈가 바뀌어도 정해진 시간보다 먼저 보내지 않는다.
      const before = server.log.length
      sync.wake()
      await shoes.rename((await shoes.list())[0]!.id, `이름 ${remaining}`)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(server.log).toHaveLength(before)
      expect(waits).toEqual([47_000])
      expect(isPlanned()).toBe(true)
      left = 2
    }
    left = 5
    await runNext()
    await vi.waitFor(() => expect(sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 }))
    expect(server.visible()).toEqual(['BP', 'BP', 'BP', 'BP', 'BP'])
    expect(states).not.toContain('failed')
  })

  it('실패하면 점점 늦게 다시 시도하고, 서버가 정한 시간을 지킨다', async () => {
    const { server, sync, waits, runNext } = await scheduled()
    const errors = [new ApiError(0, 'NETWORK'), new ApiError(500, 'INTERNAL'), new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 300_000 })]
    server.interruptWith(() => {
      const error = errors.shift()
      if (error) throw error
    })
    await sync.signIn(accountOf('me@example.com'))
    for (let index = 0; index < 4; index += 1) await runNext()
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
      const named = new Set<string>()
      /** 기기마다 지우려고 숨긴 슈와 그때 보이던 판 */
      const hidden = group.map(() => new Map<string, string[]>())
      const settle = async (index: number, id: string, isUndone: boolean) => {
        const target = group[index]!
        const rounds = hidden[index]!.get(id)!
        hidden[index]!.delete(id)
        if (isUndone) return target.shoes.restore((await target.shoes.get(id))!)
        // 그사이 다른 기기에서 고쳐 다시 보이는 슈는 지워지지 않는다.
        if ((await target.shoes.get(id))?.deletedAt !== undefined) {
          for (const round of rounds) recorded.delete(round)
          named.delete(id)
        }
        await target.shoes.purge(id)
      }
      const type = (target: (typeof group)[number]) => {
        if (target.recorder.record({ winner: (['banker', 'player', 'tie'] as const)[random(3)]!, playerPair: false, bankerPair: false })) return
        recorded.add(target.recorder.getSnapshot().shoe!.rounds.at(-1)!.id)
      }
      for (let step = 0; step < 40; step += 1) {
        const index = random(3)
        const target = group[index]!
        const action = random(13)
        if (action < 4) type(target)
        else if (action === 4) await target.recorder.startNewShoe()
        else if (action === 5) {
          const list = await target.shoes.list()
          if (list.length > 0) await target.recorder.openShoe(list[random(list.length)]!.id)
        } else if (action === 6) {
          const list = await target.shoes.list()
          const shoe = list[random(list.length)]
          if (shoe) await target.shoes.rename(shoe.id, `이름 ${step}`)
          if (shoe) named.add(shoe.id)
        } else if (action === 7) {
          const last = target.recorder.getSnapshot().shoe?.rounds.at(-1)
          if (last && !target.recorder.dispatch({ type: 'undo' })) recorded.delete(last.id)
        } else if (action === 8) {
          await target.recorder.settled()
          const list = await target.shoes.list()
          const shoe = list[random(list.length)]
          if (shoe) hidden[index]!.set(shoe.id, shoe.rounds.map((item) => item.id))
          if (shoe) await target.shoes.hide(shoe.id)
          // 다른 화면에서 지우고 기록판으로 돌아오는 동안 기록기는 그 슈를 내려놓는다.
          await target.recorder.settled()
        } else if (action === 9) {
          const [id] = hidden[index]!.keys()
          if (id) await settle(index, id, random(2) === 0)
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
      for (const [index, waiting] of hidden.entries()) for (const id of [...waiting.keys()]) await settle(index, id, random(2) === 0)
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
      // 이름을 지운 적이 없으므로, 한 번이라도 붙인 이름은 그 슈나 갈라진 사본에 남아 있다.
      const isNamed = (id: string): boolean => lists.flat().some((shoe) => (shoe.id === id && shoe.title !== '') || (shoe.conflictOf === id && isNamed(shoe.id)))
      expect(lists[0]!.filter((shoe) => named.has(shoe.id) && !isNamed(shoe.id)).map((shoe) => shoe.id), `seed ${seed}`).toEqual([])
      for (const target of group) {
        expect(target.sync.getSnapshot(), `seed ${seed}`).toMatchObject({ state: 'idle', pendingCount: 0 })
        expect((await target.shoes.list()).filter((shoe) => shoe.status === 'active').length).toBeLessThanOrEqual(1)
      }
    }
  }, 120_000)
})
