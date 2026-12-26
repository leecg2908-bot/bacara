import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../workers/maintenance/index.ts'
import { migrate, openDatabase, reset, rows } from '../functions/api/v1/_lib/helpers.ts'
import { signIn } from '../functions/api/v1/_lib/signIn.ts'

const root = join(import.meta.dirname, '../..')
const NOW = Date.UTC(2027, 0, 15)
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const hash = (letter: string) => letter.repeat(64)

let database: Awaited<ReturnType<typeof openDatabase>>
beforeAll(async () => {
  database = await openDatabase()
  await migrate(database.db)
})
beforeEach(() => reset(database.db))
afterEach(() => vi.restoreAllMocks())
afterAll(() => database.close())

const run = (sql: string, ...values: unknown[]) => database.db.prepare(sql).bind(...values).run()
const code = (id: string, expiresAt: number) => run('INSERT INTO login_codes (id, email_hash, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, 1)', id, hash('a'), hash('b'), expiresAt)
const limit = (letter: string, startedAt: number) => run("INSERT INTO rate_limits VALUES (?, 'sync-ip', ?, 1)", hash(letter), startedAt)
const shoe = (userId: string, title: string, deletedAt: number | null) =>
  run("INSERT INTO shoes (user_id, id, title, status, rounds_json, round_count, revision, started_at, updated_at, deleted_at) VALUES (?, ?, ?, 'closed', '[]', 0, 1, 1, 1, ?)", userId, crypto.randomUUID(), title, deletedAt)
const cleanUp = () => worker.scheduled({ scheduledTime: NOW }, { DB: database.db })

describe('정기 삭제', () => {
  it('DB 설계 7장의 기한이 지난 것만 지운다. 아무도 접속하지 않아도 된다', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const ended = await signIn(database.db, 'ended@example.com')
    const active = await signIn(database.db, 'active@example.com')
    await run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', NOW, ended.userId)
    await run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', NOW + 1, active.userId)
    await code('지남', NOW)
    await code('유효', NOW + 1)
    await limit('c', NOW - DAY)
    await limit('d', NOW - DAY + 1)
    // 여러 사용자의 것을 한 번에 지운다. 지우지 않은 슈는 아무리 오래돼도 남긴다.
    for (const { userId } of [ended, active]) {
      await shoe(userId, '30일 지남', NOW - 30 * DAY)
      await shoe(userId, '아직 알려야 함', NOW - 30 * DAY + 1)
      await shoe(userId, '지우지 않음', null)
    }

    await cleanUp()

    expect(await rows(database.db, 'SELECT user_id FROM sessions')).toEqual([{ user_id: active.userId }])
    expect(await rows(database.db, 'SELECT id FROM login_codes')).toEqual([{ id: '유효' }])
    expect(await rows(database.db, 'SELECT subject_hash FROM rate_limits')).toEqual([{ subject_hash: hash('d') }])
    expect(await rows(database.db, 'SELECT title, count(*) AS count FROM shoes GROUP BY title ORDER BY title')).toEqual([{ title: '아직 알려야 함', count: 2 }, { title: '지우지 않음', count: 2 }])
    // 슈의 수를 세는 트리거도 함께 맞춘다.
    expect(await rows(database.db, 'SELECT shoe_count FROM users')).toEqual([{ shoe_count: 2 }, { shoe_count: 2 }])
  })

  it('로그에는 끝났다는 것만 남기고 계정이나 기록의 내용은 남기지 않는다', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await cleanUp()
    expect(log.mock.calls).toEqual([['cleanup done']])
  })

  it('DB가 실패하면 실행도 실패로 끝나 Cloudflare의 실행 기록에 남는다', async () => {
    const DB = { ...database.db, prepare: (sql: string) => database.db.prepare(sql), batch: () => Promise.reject(new Error('D1')) }
    await expect(worker.scheduled({ scheduledTime: NOW }, { DB })).rejects.toThrow('D1')
  })

  it('표를 모두 훑지 않고 인덱스로 찾는다', async () => {
    const statements: string[] = []
    const DB = { ...database.db, batch: (list: Parameters<typeof database.db.batch>[0]) => database.db.batch(list), prepare: (sql: string) => (statements.push(sql), database.db.prepare(sql)) }
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await worker.scheduled({ scheduledTime: NOW }, { DB })
    expect(statements).toHaveLength(4)
    for (const sql of statements) {
      const plan = await rows<{ detail: string }>(database.db, `EXPLAIN QUERY PLAN ${sql}`, NOW)
      expect(plan[0]!.detail, sql).toMatch(/^SEARCH .* USING (?:COVERING )?INDEX idx_/)
    }
  })
})

describe('설정', () => {
  const read = (path: string) => ts.parseConfigFileTextToJson(path, readFileSync(join(root, path), 'utf8')).config
  const site = read('wrangler.jsonc')
  const maintenance = read('workers/maintenance/wrangler.jsonc')

  it.each(['preview', 'production'])('%s에서 사이트와 같은 D1을 정리한다', (environment) => {
    const pick = ({ binding, database_name, database_id }: Record<string, string>) => ({ binding, database_name, database_id })
    expect(maintenance.env[environment].d1_databases.map(pick)).toEqual(site.env[environment].d1_databases.map(pick))
  })

  it('코드와 요청 제한 기록이 기한에서 24시간을 넘기지 않게 한 시간마다 돌고, 밖에서 부를 주소는 없다', () => {
    expect(maintenance.triggers.crons).toEqual([expect.stringMatching(/^\d{1,2} \* \* \* \*$/)])
    expect(maintenance.workers_dev).toBe(false)
    expect(maintenance.preview_urls).toBe(false)
    expect(maintenance.routes ?? maintenance.route).toBeUndefined()
    expect(Object.keys(worker)).toEqual(['scheduled'])
  })
})
