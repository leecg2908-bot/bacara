import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hmac } from '../../../../functions/api/v1/_lib/crypto.ts'
import type { Database } from '../../../../functions/api/v1/_lib/db.ts'
import { onRequest as me } from '../../../../functions/api/v1/me.ts'
import { call, migrate, openDatabase, reset, rows, SECRET, useUp, type TestEnv } from './_lib/helpers.ts'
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
const hashOf = (email: string) => hmac(SECRET, `email:${email}`)
const loginCode = async (email: string) =>
  db
    .prepare('INSERT INTO login_codes (id, email_hash, code_hash, expires_at, created_at) VALUES (?, ?, ?, 2, 1)')
    .bind(crypto.randomUUID(), await hashOf(email), 'f'.repeat(64))
    .run()

describe('/api/v1/me', () => {
  it('이용 권한 행이 없으면 free', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    const response = await call(me, env, { cookie, origin: null })

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ id: expect.stringMatching(/^[0-9a-f]{64}$/) as string, email: 'a@example.com', locale: 'ko', plan: 'free' })
  })

  it('계정의 ID는 다시 로그인해도 같고, 지우고 다시 만들거나 비밀값을 바꾸면 달라진다', async () => {
    const idOf = async (cookie: string, secret = SECRET) =>
      ((await (await call(me, { ...env, AUTH_SECRET: secret }, { cookie })).json()) as { id: string }).id
    const first = await signIn(db, 'a@example.com')
    const id = await idOf(first.cookie)
    // DB의 ID를 그대로 내보내지 않는다.
    expect(id).not.toContain(first.userId)
    expect(await idOf((await signIn(db, 'a@example.com')).cookie)).toBe(id)
    expect(await idOf((await signIn(db, 'b@example.com')).cookie)).not.toBe(id)
    expect(await idOf(first.cookie, SECRET.replace('x', 'y'))).not.toBe(id)
    await call(me, env, { method: 'DELETE', cookie: first.cookie })
    expect(await idOf((await signIn(db, 'a@example.com')).cookie)).not.toBe(id)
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
    for (const email of ['a@example.com', 'b@example.com']) await loginCode(email)

    const response = await call(me, env, { method: 'DELETE', cookie: mine.cookie })

    expect(response.status).toBe(204)
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
    for (const table of ['sessions', 'shoes', 'entitlements']) {
      expect(await rows(db, `SELECT user_id FROM ${table}`)).toEqual([{ user_id: other.userId }])
    }
    expect(await rows(db, 'SELECT id FROM users')).toEqual([{ id: other.userId }])
    expect(await rows(db, 'SELECT email_hash FROM login_codes')).toEqual([{ email_hash: await hashOf('b@example.com') }])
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

  it('읽기 API도 계정당 분당 300회를 넘으면 429와 Retry-After로 제한한다', async () => {
    const { cookie, userId } = await signIn(db, 'a@example.com')
    await useUp(db, `user:${userId}`, 'sync-read', 300)
    const response = await call(me, env, { cookie })
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('세션을 찾기 전에 IP로 제한해, 가짜 쿠키 대량 요청도 429로 막는다', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    await useUp(db, 'ip:203.0.113.1', 'sync-ip', 600)
    expect((await call(me, env, { cookie: `__Host-session=${'A'.repeat(43)}` })).status).toBe(429)
    expect((await call(me, env, { method: 'DELETE', cookie })).status).toBe(429)
    expect(await rows(db, 'SELECT * FROM users')).toHaveLength(1)
  })
})
