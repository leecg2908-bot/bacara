// 진짜 로컬 D1(workerd)을 띄운다. 파일마다 메모리 DB 하나, 테스트마다 행을 비운다.
import './nodeGlobals.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { hmac } from '../../../../../functions/api/v1/_lib/crypto.ts'
import type { Database } from '../../../../../functions/api/v1/_lib/db.ts'

const root = join(import.meta.dirname, '../../../../..')
export const ORIGIN = 'https://app.example'
export const SECRET = 'test-secret-'.padEnd(40, 'x')

// 다른 작업으로 컴퓨터가 바쁘면 D1 왕복이 수십 ms까지 늘어난다.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

/** 지금 창에서 이미 count번 요청한 것으로 만든다. 한도 검사를 적은 요청으로 확인한다. */
export const useUp = async (db: Database, subject: string, bucket: string, count: number) =>
  db
    .prepare('INSERT INTO rate_limits VALUES (?, ?, ?, ?)')
    .bind(await hmac(SECRET, subject), bucket, Date.now(), count)
    .run()

export interface TestEnv {
  DB: Database
  AUTH_SECRET?: string
  DEV_MAILBOX_URL?: string
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
  GCP_PROJECT_ID?: string
  GCP_CLIENT_EMAIL?: string
  GCP_PRIVATE_KEY?: string
}

export async function openDatabase() {
  const proxy = await getPlatformProxy<{ DB: Database }>({
    configPath: join(root, 'wrangler.jsonc'),
    persist: false,
    remoteBindings: false,
    envFiles: [],
  })
  return { db: proxy.env.DB, close: () => proxy.dispose() }
}

/** 배포할 때처럼 파일 순서대로 적용한다. upTo를 주면 그 파일까지만 적용한다. */
export async function migrate(db: Database, files: (name: string) => boolean = () => true) {
  const folder = join(root, 'migrations')
  for (const name of readdirSync(folder).sort().filter(files)) {
    const statements = unstable_splitSqlQuery(readFileSync(join(folder, name), 'utf8'))
    await db.batch(statements.map((statement) => db.prepare(statement)))
  }
}

export async function reset(db: Database) {
  // users를 지우면 sessions, shoes, entitlements가 함께 지워진다.
  await db.batch(['users', 'login_codes', 'rate_limits'].map((table) => db.prepare(`DELETE FROM ${table}`)))
}

export const rows = async <T = Record<string, unknown>>(db: Database, sql: string, ...values: unknown[]) =>
  (await db.prepare(sql).bind(...values).all<T>()).results

export interface CallOptions {
  method?: string
  url?: string
  body?: unknown
  /** 그대로 보낼 본문 문자열 */
  raw?: string
  cookie?: string
  /** null이면 Origin을 보내지 않는다. */
  origin?: string | null
  /** null이면 cf-connecting-ip를 보내지 않는다(프록시 구성 실수 재현). */
  ip?: string | null
  headers?: Record<string, string>
  params?: Record<string, string>
}

type Handler = (context: { request: Request; env: TestEnv; params: Record<string, string> }) => Promise<Response>

export function call(handler: Handler, env: TestEnv, options: CallOptions = {}) {
  const { method = 'GET', url = '/', body, raw, cookie, origin = ORIGIN, ip = '203.0.113.1' } = options
  const headers = new Headers(ip === null ? {} : { 'cf-connecting-ip': ip })
  const text = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  if (text !== undefined) headers.set('content-type', 'application/json')
  if (cookie) headers.set('cookie', cookie)
  if (origin !== null) headers.set('origin', origin)
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value)
  const request = new Request(ORIGIN + url, { method, headers, ...(text !== undefined && { body: text }) })
  return handler({ request, env, params: options.params ?? {} })
}
