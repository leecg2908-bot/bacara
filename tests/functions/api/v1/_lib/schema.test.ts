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

describe('0001_initial.sql (로컬 D1)', () => {
  it('설계의 테이블과 색인이 만들어진다', async () => {
    const names = await rows<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    expect(names.map((row) => row.name)).toEqual([
      'entitlements',
      'idx_login_codes_email',
      'idx_sessions_user',
      'idx_shoes_sync',
      'login_codes',
      'rate_limits',
      'sessions',
      'shoes',
      'users',
    ])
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
