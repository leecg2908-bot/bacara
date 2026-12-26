import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../../../../functions/api/v1/_lib/db.ts'
import { migrate, openDatabase, reset, rows } from './helpers.ts'

let db: Database
let close: () => Promise<void>
const USER = '11111111-1111-4111-8111-111111111111'
const SHOE = '22222222-2222-4222-8222-222222222222'
const HASH = 'a'.repeat(64)

beforeAll(async () => {
  ;({ db, close } = await openDatabase())
  await migrate(db)
})
afterAll(() => close())
beforeEach(() => reset(db))

const insertUser = (id = USER, email = 'a@example.com') =>
  db.prepare('INSERT INTO users (id, email, created_at, updated_at) VALUES (?, ?, 1, 1)').bind(id, email).run()

const insertShoe = (revision = 1) =>
  db
    .prepare(
      `INSERT INTO shoes (user_id, id, status, rounds_json, round_count, revision, started_at, updated_at)
       VALUES (?, ?, 'active', '{"v":1,"rounds":[]}', 0, ?, 1, 1)`,
    )
    .bind(USER, SHOE, revision)
    .run()

describe('DB 스키마 (로컬 D1)', () => {
  it('설계의 테이블과 색인이 만들어진다', async () => {
    const names = await rows<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    expect(names.map((row) => row.name)).toEqual([
      'entitlements',
      'idx_login_codes_email',
      'idx_login_codes_expiry',
      'idx_rate_limits_window',
      'idx_sessions_expiry',
      'idx_sessions_user',
      'idx_shoes_deleted',
      'idx_shoes_deleted_at',
      'idx_shoes_sync',
      'login_codes',
      'rate_limits',
      'sessions',
      'shoe_added',
      'shoe_removed',
      'shoes',
      'users',
    ])
  })

  it('요청마다 실행하는 정리와 조회가 표를 모두 훑지 않는다', async () => {
    const plans = await Promise.all(
      [
        'DELETE FROM shoes WHERE user_id = ? AND deleted_at <= ?',
        'DELETE FROM shoes WHERE deleted_at <= ?',
        'SELECT id FROM shoes WHERE user_id = ? AND (updated_at, id) > (?, ?) ORDER BY updated_at, id LIMIT ?',
        'DELETE FROM login_codes WHERE email_hash = ? OR expires_at <= ?',
        'DELETE FROM sessions WHERE expires_at <= ?',
        'DELETE FROM rate_limits WHERE window_started_at <= ?',
      ].map((sql) => rows<{ detail: string }>(db, `EXPLAIN QUERY PLAN ${sql}`, ...sql.match(/\?/g)!.map(() => 1))),
    )
    for (const plan of plans) expect(plan.map((row) => row.detail).filter((detail) => detail.startsWith('SCAN'))).toEqual([])
  })

  it('저장한 슈의 수를 센다. 계정을 지우는 것도 막지 않는다', async () => {
    const count = () => rows(db, 'SELECT shoe_count FROM users')
    await insertUser()
    await insertShoe()
    await db.prepare("INSERT INTO shoes SELECT user_id, ?, title, status, rounds_json, 0, 1, 1, 1, 1, NULL FROM shoes").bind(crypto.randomUUID()).run()
    expect(await count()).toEqual([{ shoe_count: 2 }])
    await db.prepare('UPDATE shoes SET deleted_at = 1').run()
    expect(await count()).toEqual([{ shoe_count: 2 }])
    await db.prepare('DELETE FROM shoes WHERE id = ?').bind(SHOE).run()
    expect(await count()).toEqual([{ shoe_count: 1 }])
    await db.prepare('DELETE FROM users').run()
    expect(await rows(db, 'SELECT * FROM shoes')).toEqual([])
  })

  it('이미 저장된 슈가 있는 DB에 0002를 적용하면 그 슈부터 센다', async () => {
    const old = await openDatabase()
    try {
      await migrate(old.db, (name) => name.startsWith('0001'))
      await old.db.prepare("INSERT INTO users (id, email, created_at, updated_at) VALUES (?, 'a@example.com', 1, 1)").bind(USER).run()
      await old.db.prepare("INSERT INTO shoes VALUES (?, ?, '', 'closed', '{\"v\":1,\"rounds\":[]}', 0, 1, 1, 1, 1, NULL)").bind(USER, SHOE).run()
      await migrate(old.db, (name) => name.startsWith('0002'))
      expect(await rows(old.db, 'SELECT shoe_count FROM users')).toEqual([{ shoe_count: 1 }])
    } finally {
      await old.close()
    }
  })

  it('이전 revision이 다르거나 삭제 표시된 행은 갱신되지 않아 충돌을 알 수 있다', async () => {
    await insertUser()
    await insertShoe(3)
    const update = (revision: number) =>
      rows(
        db,
        `UPDATE shoes SET revision = revision + 1 WHERE user_id = ? AND id = ? AND revision = ? AND deleted_at IS NULL
         RETURNING revision`,
        USER,
        SHOE,
        revision,
      )

    expect(await update(2)).toEqual([])
    expect(await update(3)).toEqual([{ revision: 4 }])
    await db.prepare('UPDATE shoes SET deleted_at = 1').run()
    expect(await update(4)).toEqual([])
  })

  it('계정을 지우면 세션, 슈, 이용 권한이 함께 지워진다', async () => {
    await insertUser()
    await insertShoe()
    await db.batch([
      db.prepare("INSERT INTO sessions VALUES (?, ?, 'web', 9, 1)").bind(HASH, USER),
      db.prepare("INSERT INTO entitlements VALUES (?, 'pro', NULL, 1)").bind(USER),
    ])

    await db.prepare('DELETE FROM users WHERE id = ?').bind(USER).run()

    for (const table of ['sessions', 'shoes', 'entitlements']) {
      expect(await rows(db, `SELECT * FROM ${table}`)).toEqual([])
    }
  })

  it('제약을 어기는 값은 거절한다', async () => {
    await insertUser()
    await expect(insertUser(crypto.randomUUID(), 'A@example.com')).rejects.toThrow(/CHECK/)
    await expect(insertShoe(0)).rejects.toThrow(/CHECK/)
    await expect(db.prepare("INSERT INTO sessions VALUES (?, 'nobody', 'web', 9, 1)").bind(HASH).run()).rejects.toThrow(
      /FOREIGN KEY/,
    )
    await expect(db.prepare("INSERT INTO rate_limits VALUES (?, 'other', 1, 1)").bind(HASH).run()).rejects.toThrow(/CHECK/)
  })
})
