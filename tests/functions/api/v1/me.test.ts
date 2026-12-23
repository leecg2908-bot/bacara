import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../../../functions/api/v1/_lib/db.ts'
import { onRequest as me } from '../../../../functions/api/v1/me.ts'
import { call, migrate, openDatabase, reset, rows, SECRET, type TestEnv } from './_lib/helpers.ts'
import { signIn } from './_lib/signIn.ts'

let db: Database
let close: () => Promise<void>
let env: TestEnv

beforeAll(async () => {
  ;({ db, close } = await openDatabase())
  await migrate(db)
})
afterAll(() => close())
beforeEach(async () => {
  await reset(db)
  env = { DB: db, AUTH_SECRET: SECRET }
})

const entitle = (userId: string, validUntil: number | null) =>
  db.prepare("INSERT INTO entitlements VALUES (?, 'pro', ?, 1)").bind(userId, validUntil).run()
const shoe = (userId: string) =>
  db
    .prepare(
      `INSERT INTO shoes (user_id, id, status, rounds_json, round_count, revision, started_at, updated_at)
       VALUES (?, ?, 'active', '{"v":1,"rounds":[]}', 0, 1, 1, 1)`,
    )
    .bind(userId, crypto.randomUUID())
    .run()

describe('/api/v1/me', () => {
  it('이용 권한 행이 없으면 free', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    const response = await call(me, env, { cookie, origin: null })

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ email: 'a@example.com', locale: 'ko', plan: 'free' })
  })

  it.each([
    [null, 'pro'],
    [Date.now() + 100_000, 'pro'],
    [1, 'free'],
  ])('valid_until이 %s이면 %s', async (validUntil, plan) => {
    const { cookie, userId } = await signIn(db, 'a@example.com')
    await entitle(userId, validUntil)
    expect(await (await call(me, env, { cookie })).json()).toMatchObject({ plan })
  })

  it('삭제하면 내 세션, 슈, 이용 권한, 로그인 코드가 모두 사라지고 남의 것은 남는다', async () => {
    const mine = await signIn(db, 'a@example.com')
    await signIn(db, 'a@example.com')
    const other = await signIn(db, 'b@example.com')
    for (const user of [mine, other]) {
      await entitle(user.userId, null)
      await shoe(user.userId)
    }

    const response = await call(me, env, { method: 'DELETE', cookie: mine.cookie })

    expect(response.status).toBe(204)
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
    for (const table of ['sessions', 'shoes', 'entitlements']) {
      expect(await rows(db, `SELECT user_id FROM ${table}`)).toEqual([{ user_id: other.userId }])
    }
    expect(await rows(db, 'SELECT id FROM users')).toEqual([{ id: other.userId }])
    expect((await call(me, env, { cookie: mine.cookie })).status).toBe(401)
  })

  it('세션이 없으면 401, Origin이 다르거나 없으면 삭제 거절, 다른 메서드는 405', async () => {
    const { cookie } = await signIn(db, 'a@example.com')

    expect((await call(me, env)).status).toBe(401)
    expect((await call(me, env, { method: 'DELETE' })).status).toBe(401)
    for (const origin of ['https://evil.example', null]) {
      expect((await call(me, env, { method: 'DELETE', cookie, origin })).status).toBe(403)
    }
    const response = await call(me, env, { method: 'POST', cookie, body: {} })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, DELETE')
    expect(await rows(db, 'SELECT * FROM users')).toHaveLength(1)
  })
})
