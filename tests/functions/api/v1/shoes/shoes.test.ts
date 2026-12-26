import { decodeSyncShoe, encodeRounds, type SyncShoe } from '@scoreboard/core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../../../../functions/api/v1/_lib/db.ts'
import { onRequest as item } from '../../../../../functions/api/v1/shoes/[id].ts'
import { onRequest as list } from '../../../../../functions/api/v1/shoes/index.ts'
import { call, migrate, openDatabase, reset, rows, SECRET, useUp, type CallOptions, type TestEnv } from '../_lib/helpers.ts'
import { signIn } from '../_lib/signIn.ts'

let db: Database
let close: () => Promise<void>
let env: TestEnv
let me: { userId: string; cookie: string }
let other: { userId: string; cookie: string }
const NOW = Date.UTC(2026, 11, 23)
const ID = '22222222-2222-4222-8222-222222222222'

beforeAll(async () => {
  ;({ db, close } = await openDatabase())
  await migrate(db)
})
afterAll(() => close())
beforeEach(async () => {
  await reset(db)
  env = { DB: db, AUTH_SECRET: SECRET }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  me = await signIn(db, 'me@example.com')
  other = await signIn(db, 'other@example.com')
})
afterEach(() => vi.useRealTimers())

const shoe = (patch: Partial<SyncShoe> = {}): SyncShoe => ({
  id: ID,
  title: '첫 슈',
  status: 'active',
  rounds: encodeRounds([
    { id: 'r1', winner: 'banker', playerPair: false, bankerPair: true, source: 'auto', recordedAt: 5 },
  ]),
  startedAt: 10,
  updatedAt: 20,
  revision: 0,
  schemaVersion: 1,
  ...patch,
})

const put = (body: unknown, options: CallOptions = {}, id = ID) =>
  call(item, env, { method: 'PUT', params: { id }, body, cookie: me.cookie, ...options })
const remove = (revision: unknown, options: CallOptions = {}, id = ID) =>
  call(item, env, {
    method: 'DELETE',
    url: `/api/v1/shoes/${id}?revision=${revision}`,
    params: { id },
    cookie: me.cookie,
    ...options,
  })
const get = async (cursor?: string, cookie = me.cookie) => {
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`
  const response = await call(list, env, { url: `/api/v1/shoes${query}`, cookie, origin: null })
  expect(response.status).toBe(200)
  return (await response.json()) as { shoes: SyncShoe[]; nextCursor: string | null; hasMore: boolean }
}
const codeOf = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code
const stored = () => rows(db, 'SELECT * FROM shoes ORDER BY user_id, id')

describe('PUT /api/v1/shoes/:id', () => {
  it('새 슈를 저장하고 revision 1과 서버 시각을 돌려준다', async () => {
    const response = await put(shoe({ updatedAt: 999 }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ revision: 1, updatedAt: NOW })
    const { shoes } = await get()
    expect(shoes).toEqual([shoe({ revision: 1, updatedAt: NOW })])
    expect(decodeSyncShoe(shoes[0]).ok).toBe(true)
    expect(await rows(db, 'SELECT round_count FROM shoes')).toEqual([{ round_count: 1 }])
  })

  it('이전 revision이 맞으면 갱신하고, 다르거나 0인데 이미 있으면 409와 서버의 현재 내 슈를 돌려주며 바뀌지 않는다', async () => {
    await put(shoe())
    vi.setSystemTime(NOW + 1000)
    const updated = await put(shoe({ revision: 1, title: '둘', status: 'closed' }))
    expect(await updated.json()).toEqual({ revision: 2, updatedAt: NOW + 1000 })

    const before = await stored()
    for (const revision of [0, 1, 3]) {
      const response = await put(shoe({ revision, title: '덮어쓰기' }))
      expect(response.status).toBe(409)
      const body = (await response.json()) as { error: { code: string; shoe?: SyncShoe } }
      expect(body.error.code).toBe('REVISION_CONFLICT')
      expect(body.error.shoe).toMatchObject({ id: ID, revision: 2, title: '둘', status: 'closed' })
    }
    expect(await stored()).toEqual(before)
  })

  it('판에 적은 카드를 새로 저장할 때, 고칠 때, 충돌을 알릴 때 모두 그대로 돌려준다', async () => {
    const round = (id: string, cards?: number[]) => ({
      id, winner: 'player' as const, playerPair: false, bankerPair: false, source: 'confirmed' as const, recordedAt: 5, ...(cards && { cards }),
    })
    // 카드를 적지 않은 판에 카드가 생겨도 안 된다.
    const first = encodeRounds([round('r1', [9, 0, 0, 7]), round('r2'), round('r3', [1, 2, 3, 0, 5, 6])])
    expect(first.rounds.map(({ c }) => c)).toEqual([[9, 0, 0, 7], undefined, [1, 2, 3, 0, 5, 6]])
    expect((await put(shoe({ rounds: first }))).status).toBe(200)
    expect((await get()).shoes).toEqual([shoe({ rounds: first, revision: 1, updatedAt: NOW })])

    const second = encodeRounds([round('r1', [8, 0, 0, 7]), round('r2', [4, 1, 5, 2]), round('r3')])
    expect((await put(shoe({ rounds: second, revision: 1 }))).status).toBe(200)
    expect((await get()).shoes).toEqual([shoe({ rounds: second, revision: 2, updatedAt: NOW })])

    for (const response of [await put(shoe({ rounds: first, revision: 1 })), await remove(1)]) {
      expect(response.status).toBe(409)
      const body = (await response.json()) as { error: { shoe?: SyncShoe } }
      expect(body.error.shoe?.rounds).toEqual(second)
    }
  })

  it('저장된 행이 깨져 있으면 충돌 응답에 슈를 넣지 않되 500이 되지는 않는다', async () => {
    await put(shoe())
    await db.prepare(`UPDATE shoes SET rounds_json = '{"v":1}' WHERE id = ?`).bind(ID).run()

    const response = await put(shoe({ revision: 9 }))
    expect(response.status).toBe(409)
    const body = (await response.json()) as { error: Record<string, unknown> }
    expect(body.error.code).toBe('REVISION_CONFLICT')
    // 클라이언트는 슈 없는 409를 받으면 그 슈를 동기화에서 떼어 내고 나머지를 계속 민다.
    expect(body.error).not.toHaveProperty('shoe')

    const removed = await remove(9)
    expect(removed.status).toBe(409)
    expect((await removed.json()) as object).not.toHaveProperty('error.shoe')
  })

  it('대문자 UUID로 보내도 소문자로 저장되어 같은 슈가 둘이 되지 않는다', async () => {
    const upper = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
    expect((await put(shoe({ id: upper }), {}, upper)).status).toBe(200)
    expect((await put(shoe({ id: upper.toLowerCase() }), {}, upper.toLowerCase())).status).toBe(409)
    expect((await get()).shoes.map((item) => item.id)).toEqual([upper.toLowerCase()])
  })

  it('같은 revision으로 동시에 저장하면 하나만 성공한다', async () => {
    const created = await Promise.all([put(shoe({ title: 'a' })), put(shoe({ title: 'b' }))])
    expect(created.map((r) => r.status).sort()).toEqual([200, 409])

    const updated = await Promise.all(Array.from({ length: 4 }, (_, i) => put(shoe({ revision: 1, title: `${i}` }))))
    expect(updated.map((r) => r.status).sort()).toEqual([200, 409, 409, 409])
    expect(await rows(db, 'SELECT revision FROM shoes')).toEqual([{ revision: 2 }])
  })

  it('revision이 같은 내 다른 슈는 그대로 둔다', async () => {
    const next = crypto.randomUUID()
    await put(shoe())
    await put(shoe({ id: next, title: '둘째' }), {}, next)
    expect((await put(shoe({ revision: 1, title: '고친 이름' }))).status).toBe(200)
    expect(await rows(db, 'SELECT title, revision FROM shoes ORDER BY title')).toEqual([{ title: '고친 이름', revision: 2 }, { title: '둘째', revision: 1 }])
  })

  it('남의 슈 ID와 없는 슈 ID의 응답이 같고 남의 슈는 그대로다', async () => {
    await put(shoe(), { cookie: other.cookie })
    const before = await stored()
    const missing = '33333333-3333-4333-8333-333333333333'

    const theirs = await put(shoe({ revision: 1 }))
    const nothing = await put(shoe({ revision: 1, id: missing }), {}, missing)
    expect([theirs.status, await theirs.text()]).toEqual([nothing.status, await nothing.text()])
    expect(theirs.status).toBe(409)
    expect(await stored()).toEqual(before)
  })

  it('다른 사용자가 쓰는 ID로도 내 슈를 따로 만든다 (키는 user_id, id)', async () => {
    await put(shoe({ title: '남의 것' }), { cookie: other.cookie })
    expect((await put(shoe({ title: '내 것' }))).status).toBe(200)

    expect((await get()).shoes.map((s) => s.title)).toEqual(['내 것'])
    expect((await get(undefined, other.cookie)).shoes.map((s) => s.title)).toEqual(['남의 것'])
  })

  it('삭제 표시된 슈는 어떤 revision으로도 409', async () => {
    await put(shoe())
    await remove(1)
    for (const revision of [0, 1, 2]) expect((await put(shoe({ revision }))).status).toBe(409)
  })

  it.each([
    ['conflictOf', { ...shoe(), conflictOf: ID }, 'INVALID_SHOE'],
    ['모르는 키', { ...shoe(), extra: 1 }, 'INVALID_SHOE'],
    ['삭제 표시', shoe({ deletedAt: 1 }), 'INVALID_SHOE'],
    ['긴 제목', shoe({ title: 'x'.repeat(61) }), 'INVALID_SHOE'],
    ['중복 판 ID', shoe({ rounds: { v: 1, rounds: [...shoe().rounds.rounds, ...shoe().rounds.rounds] } }), 'INVALID_SHOE'],
    ['다른 id', shoe({ id: '33333333-3333-4333-8333-333333333333' }), 'INVALID_SHOE'],
    ['배열', [], 'INVALID_REQUEST'],
  ])('%s는 400이고 저장하지 않는다', async (_, body, code) => {
    const response = await put(body)
    expect(response.status).toBe(400)
    expect(await codeOf(response)).toBe(code)
    expect(await stored()).toEqual([])
  })

  it('본문이 128KB를 넘으면 413, JSON이 아니면 415', async () => {
    expect((await put(undefined, { raw: ' '.repeat(131_073) })).status).toBe(413)
    expect((await put(undefined, { raw: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(415)
  })

  it('200판을 모두 채운 슈를 저장한다', async () => {
    const rounds = Array.from({ length: 200 }, (_, i) => ({
      id: `${i}`.padStart(64, 'r'),
      winner: 'player' as const,
      playerPair: true,
      bankerPair: true,
      source: 'manual' as const,
      recordedAt: NOW,
    }))
    expect((await put(shoe({ rounds: encodeRounds(rounds) }))).status).toBe(200)
  })

  it('사용자마다 1분에 120번. 동시에 보내도 넘지 않는다', async () => {
    await useUp(db, `user:${me.userId}`, 'sync-write', 117)
    const responses = await Promise.all(Array.from({ length: 8 }, () => put(shoe({ revision: 7 }))))
    const blocked = responses.filter((r) => r.status === 429)

    expect(blocked).toHaveLength(5)
    expect(blocked[0]!.headers.get('retry-after')).toBe('60')
    expect((await remove(1)).status).toBe(429)
    expect((await put(shoe(), { cookie: other.cookie })).status).toBe(200)
  })

  it('계정마다 저장할 수 있는 슈의 수를 넘으면 새 슈만 거절한다', async () => {
    expect((await put(shoe())).status).toBe(200)
    await db.prepare('UPDATE users SET shoe_count = 10000 WHERE id = ?').bind(me.userId).run()
    const next = crypto.randomUUID()
    const response = await put(shoe({ id: next }), {}, next)
    expect(response.status).toBe(403)
    expect(await codeOf(response)).toBe('SHOE_LIMIT')
    expect((await put(shoe({ revision: 1 }))).status).toBe(200)
    expect((await put(shoe({ id: next }), { cookie: other.cookie }, next)).status).toBe(200)
  })
})

describe('DELETE /api/v1/shoes/:id', () => {
  it('삭제 표시만 하고 revision과 서버 시각을 바꾼다. 다시 지워도 204', async () => {
    await put(shoe())
    vi.setSystemTime(NOW + 1000)

    expect((await remove(1)).status).toBe(204)
    expect((await get()).shoes).toEqual([shoe({ revision: 2, updatedAt: NOW + 1000, deletedAt: NOW + 1000 })])
    const before = await stored()
    expect((await remove(1)).status).toBe(204)
    expect(await stored()).toEqual(before)
  })

  it('revision이 다르면 409, 없거나 틀린 형식이면 400', async () => {
    await put(shoe())
    const response = await remove(2)
    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe('REVISION_CONFLICT')
    for (const revision of ['', 'x', '-1', '1.5']) expect((await remove(revision)).status).toBe(400)
    expect(await rows(db, 'SELECT deleted_at FROM shoes')).toEqual([{ deleted_at: null }])
  })

  it('revision이 같은 내 다른 슈는 지우지 않는다', async () => {
    const next = crypto.randomUUID()
    await put(shoe())
    await put(shoe({ id: next }), {}, next)
    expect((await remove(1)).status).toBe(204)
    expect(await rows(db, 'SELECT id FROM shoes WHERE deleted_at IS NULL')).toEqual([{ id: next }])
  })

  it('남의 슈는 없는 슈처럼 204이고 지워지지 않는다', async () => {
    await put(shoe(), { cookie: other.cookie })
    const before = await stored()

    for (const revision of [1, 9]) expect((await remove(revision)).status).toBe(204)
    expect((await remove(1, {}, 'not-a-uuid')).status).toBe(204)
    expect(await stored()).toEqual(before)
  })
})

describe('GET /api/v1/shoes', () => {
  const ids = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)

  it('시각이 같은 행 51개를 나눠 받아도 빠짐과 중복이 없다', async () => {
    const insert = db.prepare(
      `INSERT INTO shoes (user_id, id, status, rounds_json, round_count, revision, started_at, updated_at)
       VALUES (?, ?, 'active', '{"v":1,"rounds":[]}', 0, 1, 1, ?)`,
    )
    await db.batch([...ids].reverse().map((id) => insert.bind(me.userId, id, NOW)))

    const first = await get()
    expect(first).toMatchObject({ hasMore: true, nextCursor: `${NOW}_${ids[49]}` })
    expect(first.shoes).toHaveLength(50)
    const second = await get(first.nextCursor!)
    expect(second).toMatchObject({ hasMore: false, nextCursor: `${NOW}_${ids[50]}` })
    expect([...first.shoes, ...second.shoes].map((s) => s.id)).toEqual(ids)
    expect(await get(second.nextCursor!)).toEqual({ shoes: [], nextCursor: null, hasMore: false })
  })

  it('ID 없는 커서는 그 시각의 행을 모두 포함한다', async () => {
    await put(shoe())
    expect((await get(`${NOW}`)).shoes).toHaveLength(1)
    expect((await get(`${NOW - 5000}`)).shoes).toHaveLength(1)
    expect((await get(`${NOW + 1}`)).shoes).toHaveLength(0)
  })

  it('처음에는 빈 목록', async () => {
    expect(await get()).toEqual({ shoes: [], nextCursor: null, hasMore: false })
  })

  it.each(['', 'x', `${NOW}_`, `${NOW}_abc`, `${NOW}:${ID}`, '-1', `_${ID}`])('커서 %j는 400', async (cursor) => {
    const response = await call(list, env, { url: `/api/v1/shoes?cursor=${encodeURIComponent(cursor)}`, cookie: me.cookie })
    expect(response.status).toBe(400)
    expect(await codeOf(response)).toBe('INVALID_CURSOR')
  })

  it('깨진 rounds_json 행은 그 행만 건너뛰고 커서는 지나가, 계정 전체의 동기화가 멈추지 않는다', async () => {
    await put(shoe())
    const broken = '00000000-0000-4000-8000-00000000bad1'
    // DB의 json_valid CHECK가 비-JSON은 이미 막으므로, 남는 위험은 JSON은 유효하지만 모양이 틀린 행이다.
    await db
      .prepare(
        `INSERT INTO shoes (user_id, id, status, rounds_json, round_count, revision, started_at, updated_at)
         VALUES (?, ?, 'active', '{"v":1}', 0, 3, 1, ?)`,
      )
      .bind(me.userId, broken, NOW + 1000)
      .run()

    const result = await get()
    expect(result.shoes.map((one) => one.id)).toEqual([ID])
    // 커서가 깨진 행을 지나므로 다음 요청이 같은 행에서 막히지 않는다. 행이 고쳐져 updated_at이 바뀌면 다시 내려간다.
    expect(result).toMatchObject({ nextCursor: `${NOW + 1000}_${broken}`, hasMore: false })
  })

  it('삭제 표시한 지 30일이 지난 슈는 완전히 지운다', async () => {
    await put(shoe())
    await remove(1)
    vi.setSystemTime(NOW + 30 * 86_400_000 - 1)
    const session = await signIn(db, 'me@example.com')
    expect((await get(undefined, session.cookie)).shoes).toHaveLength(1)
    vi.setSystemTime(NOW + 30 * 86_400_000 + 1)
    const later = await signIn(db, 'me@example.com')
    expect((await get(undefined, later.cookie)).shoes).toHaveLength(0)
    expect(await stored()).toEqual([])
  })
})

describe('슈 API 공통', () => {
  it('세션이 없으면 401', async () => {
    expect((await call(list, env)).status).toBe(401)
    expect((await put(shoe(), { cookie: undefined })).status).toBe(401)
    expect((await remove(1, { cookie: undefined })).status).toBe(401)
    expect(await stored()).toEqual([])
  })

  it('PUT과 DELETE는 Origin이 다르거나 없으면 403', async () => {
    for (const origin of ['https://evil.example', null]) {
      expect((await put(shoe(), { origin })).status).toBe(403)
      expect((await remove(1, { origin })).status).toBe(403)
    }
    expect(await stored()).toEqual([])
  })

  it('허용하지 않은 메서드는 405. 슈 하나를 조회하는 경로는 없다', async () => {
    await put(shoe(), { cookie: other.cookie })
    const single = await call(item, env, { params: { id: ID }, cookie: me.cookie })
    expect(single.status).toBe(405)
    expect(single.headers.get('allow')).toBe('PUT, DELETE')
    const collection = await call(list, env, { method: 'POST', body: {}, cookie: me.cookie })
    expect(collection.status).toBe(405)
    expect(collection.headers.get('allow')).toBe('GET')
  })

  it('세션을 찾기 전에 IP로 제한해, 형식만 맞는 가짜 쿠키 대량 요청도 429로 막는다', async () => {
    const fake = { cookie: `__Host-session=${'A'.repeat(43)}` }
    await useUp(db, 'ip:203.0.113.1', 'sync-ip', 599)
    // 한도 안에서는 세션을 찾아본 뒤 거절한다.
    expect((await call(list, env, fake)).status).toBe(401)

    const blocked = await call(list, env, fake)
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await put(shoe(), fake)).status).toBe(429)
    expect((await remove(1, fake)).status).toBe(429)
    // 다른 IP의 로그인 사용자는 막히지 않는다.
    expect((await call(list, env, { cookie: me.cookie, ip: '198.51.100.9' })).status).toBe(200)
    expect(await stored()).toEqual([])
  })
})
