// P5-T1.1 보안 점검. 근거: TRD 8장, 코딩 규칙 7장과 10장. 결과는 docs/validation/security.md에 적는다.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { toSyncShoe } from '@scoreboard/core'
import ts from 'typescript'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequest as health } from '../../functions/api/v1/health.ts'
import type { Database } from '../../functions/api/v1/_lib/db.ts'
import { shoeOf } from '../../apps/web/src/testing/fakeServices.ts'
import { openMailbox, request, routes } from '../functions/api/v1/_lib/connect.ts'
import { migrate, openDatabase, reset, rows, SECRET } from '../functions/api/v1/_lib/helpers.ts'
import type { CallOptions, TestEnv } from '../functions/api/v1/_lib/helpers.ts'
import { signIn } from '../functions/api/v1/_lib/signIn.ts'

const root = join(import.meta.dirname, '../..')
const ID = '00000000-0000-4000-8000-000000000001'
const ME = 'me@example.com'
const OTHER = 'other@example.com'
const TITLE = '비밀 제목'

const files = (directory: string): string[] =>
  readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
const source = (file: string) => ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true)
function visit(node: ts.Node, look: (node: ts.Node) => void) {
  look(node)
  node.forEachChild((child) => visit(child, look))
}

const shoe = (text = 'BPT', revision = 0) => ({ ...toSyncShoe(shoeOf(text, { id: ID, title: TITLE })), revision })

/** 로그인해야 쓰는 API 전부 */
const privateCalls: [string, string, CallOptions][] = [
  ['POST', '/auth/logout', { body: {} }],
  ['GET', '/me', {}],
  ['DELETE', '/me', {}],
  ['GET', '/shoes', {}],
  ['PUT', `/shoes/${ID}`, { body: shoe() }],
  ['DELETE', `/shoes/${ID}?revision=1`, {}],
  ['POST', '/decision', { body: { clip: 'AAAA', mimeType: 'video/mp4' } }],
]
const publicCalls: [string, string, CallOptions][] = [
  ['POST', '/auth/code', { body: { email: ME } }],
  ['POST', '/auth/verify', { body: { email: ME, code: '123456' } }],
]
const everyCall = [...publicCalls, ...privateCalls]

let database: Awaited<ReturnType<typeof openDatabase>>
let mailbox: Awaited<ReturnType<typeof openMailbox>>
let env: TestEnv
beforeAll(async () => {
  database = await openDatabase()
  mailbox = await openMailbox()
  await migrate(database.db)
  env = { DB: database.db, AUTH_SECRET: SECRET, DEV_MAILBOX_URL: mailbox.url, GCP_PROJECT_ID: 'test-project', GCP_CLIENT_EMAIL: 'svc@example.com', GCP_PRIVATE_KEY: 'test-key' }
  // 영상 분석 API도 점검하되 시험이 Google에 접속하지는 않게 메일함 말고는 모두 끊는다.
  const connect = fetch
  vi.stubGlobal('fetch', (...[input, init]: Parameters<typeof fetch>) => (String(input).startsWith(mailbox.url) ? connect(input, init) : Promise.reject(new Error('시험에서 밖으로 나가는 요청'))))
})
beforeEach(() => reset(database.db))
afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  vi.unstubAllGlobals()
  mailbox.close()
  await database.close()
})

describe('SQL', () => {
  const statements = files('functions').flatMap((file) => {
    const found: { file: string; sql: string; fixed: boolean }[] = []
    visit(source(file), (node) => {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return
      // 정규식에도 exec가 있어 받는 쪽이 DB인 것만 센다.
      if (!['prepare', 'exec'].includes(node.expression.name.text) || !/db$/i.test(node.expression.expression.getText())) return
      const [argument] = node.arguments
      found.push({ file, sql: argument!.getText().replace(/\s+/g, ' '), fixed: ts.isStringLiteralLike(argument!) })
    })
    return found
  })
  const onShoes = statements.filter(({ sql }) => /\bshoes\b/i.test(sql))

  it('문자열을 이어 붙이지 않고 바인딩 변수만 쓴다', () => {
    expect(statements.length).toBeGreaterThan(20)
    expect(statements.filter(({ fixed }) => !fixed)).toEqual([])
  })

  it('소스의 모든 슈 쿼리가 user_id로 제한된다', () => {
    expect(onShoes).toHaveLength(7)
    for (const { file, sql } of onShoes) {
      const limited = /INSERT INTO/i.test(sql) ? /\(user_id, id, .*ON CONFLICT \(user_id, id\)/i : /WHERE user_id = \?/i
      expect(sql, file).toMatch(limited)
    }
  })

  it('실제로 실행한 슈 쿼리마다 세션의 사용자 ID가 묶인다', async () => {
    const { userId, cookie } = await signIn(database.db, ME)
    const ran: { sql: string; values: unknown[] }[] = []
    const DB = {
      ...database.db,
      batch: (list: Parameters<Database['batch']>[0]) => database.db.batch(list),
      prepare(sql: string) {
        const statement = database.db.prepare(sql)
        const bind = statement.bind.bind(statement)
        return Object.assign(Object.create(statement) as typeof statement, {
          bind(...values: unknown[]) {
            ran.push({ sql, values })
            return bind(...values)
          },
        })
      },
    } as Database
    for (const [method, path, options] of [
      ['PUT', `/shoes/${ID}`, { body: shoe() }],
      ['PUT', `/shoes/${ID}`, { body: shoe('BB', 1) }],
      ['GET', '/shoes', {}],
      ['DELETE', `/shoes/${ID}?revision=2`, {}],
      ['DELETE', `/shoes/${ID}?revision=2`, {}],
    ] as [string, string, CallOptions][]) {
      expect((await request({ ...env, DB }, method, path, { ...options, cookie })).ok, `${method} ${path}`).toBe(true)
    }
    expect((await request({ ...env, DB }, 'PUT', `/shoes/${ID}`, { body: shoe(), cookie })).status).toBe(409)
    const used = ran.filter(({ sql }) => /\bshoes\b/.test(sql))
    expect(new Set(used.map(({ sql }) => sql)).size).toBe(onShoes.length)
    for (const { sql, values } of used) expect(values, sql).toContain(userId)
  })
})

describe('권한과 세션', () => {
  it('점검 목록에 모든 API 파일이 들어 있다', () => {
    const apis = files('functions').filter((file) => !file.includes('/_lib/')).map((file) => file.replace(/^functions\/api\/v1|(\/index)?\.ts$/g, '').replace('[id]', ':id'))
    expect(apis.sort()).toEqual([...Object.keys(routes), '/health'].sort())
  })

  it.each(privateCalls)('%s %s: 쓸 수 없는 세션은 모두 401', async (method, path, options) => {
    const ended = await signIn(database.db, ME)
    await database.db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').bind(Date.now(), ended.userId).run()
    const deleted = await signIn(database.db, OTHER)
    await database.db.prepare('DELETE FROM users WHERE id = ?').bind(deleted.userId).run()
    const [stored] = await rows<{ token_hash: string }>(database.db, 'SELECT token_hash FROM sessions')
    const bad = {
      '쿠키 없음': undefined,
      '빈 값': '__Host-session=',
      '형식이 틀린 값': "__Host-session=' OR 1=1 --",
      '모르는 토큰': `__Host-session=${'A'.repeat(43)}`,
      '접두사 없는 이름': ended.cookie.replace('__Host-', ''),
      '만료된 세션': ended.cookie,
      '삭제한 계정': deleted.cookie,
      'DB에서 새어 나간 해시': `__Host-session=${stored!.token_hash.slice(0, 43)}`,
    }
    for (const [name, cookie] of Object.entries(bad)) {
      expect((await request(env, method, path, { ...options, ...(cookie && { cookie }) })).status, name).toBe(401)
    }
  })

  it('남의 슈는 볼 수도, 고칠 수도, 지울 수도 없다', async () => {
    const owner = await signIn(database.db, OTHER)
    const me = await signIn(database.db, ME)
    await request(env, 'PUT', `/shoes/${ID}`, { cookie: owner.cookie, body: shoe('BPT') })
    const before = await rows(database.db, 'SELECT * FROM shoes')

    expect(((await (await request(env, 'GET', '/shoes', { cookie: me.cookie })).json()) as { shoes: unknown[] }).shoes).toEqual([])
    expect((await request(env, 'PUT', `/shoes/${ID}`, { cookie: me.cookie, body: shoe('PPPP', 1) })).status).toBe(409)
    expect((await request(env, 'DELETE', `/shoes/${ID}?revision=1`, { cookie: me.cookie })).status).toBe(204)
    expect((await request(env, 'DELETE', '/me', { cookie: me.cookie })).status).toBe(204)
    expect(await rows(database.db, 'SELECT * FROM shoes')).toEqual(before)
  })

  it.each(everyCall.filter(([method]) => method !== 'GET'))('%s %s: 다른 사이트에서 보낸 요청은 로그인해 있어도 403', async (method, path, options) => {
    const { cookie } = await signIn(database.db, ME)
    for (const origin of ['https://evil.example', 'https://app.example.evil.example', 'http://app.example', 'null', null]) {
      expect((await request(env, method, path, { ...options, cookie, origin })).status, String(origin)).toBe(403)
    }
  })

  it('성공과 실패 응답 모두 캐시하지 않고 다른 사이트에 열지 않는다', async () => {
    const { cookie } = await signIn(database.db, ME)
    const responses = [await health({ request: new Request('https://app.example/api/v1/health'), env, params: {} } as never)]
    for (const [method, path, options] of everyCall) {
      responses.push(await request(env, method, path, options), await request(env, method, path, { ...options, cookie }))
    }
    for (const { headers } of responses) {
      expect(headers.get('cache-control')).toBe('no-store')
      expect(headers.get('x-content-type-options')).toBe('nosniff')
      expect([...headers.keys()].filter((name) => name.startsWith('access-control-'))).toEqual([])
    }
  })
})

describe('오류 보고와 로그', () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const

  it.each(everyCall)('%s %s: DB가 실패해도 응답과 로그에 이메일, 슈 내용, 토큰, SQL이 없다', async (method, path, options) => {
    const { cookie } = await signIn(database.db, ME)
    const logged: unknown[][] = []
    for (const name of methods) vi.spyOn(console, name).mockImplementation((...values) => void logged.push(values))
    const token = cookie.split('=')[1]!
    const leak = `UNIQUE failed: ${ME} ${token} ${TITLE} [["r1","B"]] 203.0.113.1 INSERT INTO shoes`
    // 세션 확인은 통과시키고 그다음 쿼리부터 실패하게 한다.
    const DB = {
      batch: () => Promise.reject(new Error(leak)),
      prepare(sql: string) {
        if (sql.includes('FROM sessions') && sql.includes('JOIN users')) return database.db.prepare(sql)
        const failing = { bind: () => failing, first: () => Promise.reject(new Error(leak)), run: () => Promise.reject(new Error(leak)), all: () => Promise.reject(new Error(leak)) }
        return failing
      },
    } as unknown as Database
    const response = await request({ ...env, DB }, method, path, { ...options, cookie })
    expect(response.status).toBe(500)
    const text = (await response.text()) + JSON.stringify([...response.headers]) + JSON.stringify(logged)
    for (const secret of [ME, token, TITLE, 'r1', '203.0.113.1', 'INSERT', '123456', SECRET]) expect(text).not.toContain(secret)
    expect(logged).toEqual([['api error', method, 'Error']])
  })

  it('제품 코드는 서버의 오류 한 줄과 정기 삭제 완료 한 줄 말고는 콘솔에 쓰지 않는다', () => {
    const calls: string[] = []
    for (const file of [
      ...files('functions'),
      ...files('workers'),
      ...files('packages'),
      ...files('apps/web/src').filter((path) => !/\/(dev|demo|testing)\//.test(path)),
    ]) {
      visit(source(file), (node) => {
        if (ts.isPropertyAccessExpression(node) && node.expression.getText() === 'console') calls.push(`${file} ${node.getText()}`)
      })
    }
    expect(calls).toEqual(['functions/api/v1/_lib/http.ts console.error', 'workers/maintenance/index.ts console.log'])
  })

  it('앱은 자기 서버로만 요청한다: 외부 오류 수집기가 없고 CSP도 막는다', () => {
    const calls: string[] = []
    for (const file of files('apps/web/src').filter((path) => !/\/(dev|demo|testing)\//.test(path))) {
      visit(source(file), (node) => {
        if (ts.isIdentifier(node) && ['sendBeacon', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(node.text)) calls.push(`${file} ${node.text}`)
        if (ts.isStringLiteralLike(node) && /^(https?:)?\/\//.test(node.text)) calls.push(`${file} ${node.text}`)
      })
    }
    expect(calls).toEqual([])
    const policy = /Content-Security-Policy: (.*)/.exec(readFileSync(join(root, 'apps/web/public/_headers'), 'utf8'))![1]!
    const directives = Object.fromEntries(policy.split('; ').map((part) => [part.split(' ')[0], part.split(' ').slice(1).join(' ')]))
    expect(directives).toMatchObject({
      'default-src': "'none'",
      'script-src': "'self'",
      'media-src': 'blob:',
      'connect-src': "'self'",
      'frame-ancestors': "'none'",
      'base-uri': "'none'",
    })
    expect(policy).not.toMatch(/unsafe|\*|https?:/)
  })
})

describe('비밀값', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)

  it('비밀값 파일과 영상은 저장소에 없고, 예시 파일의 값은 비어 있다', () => {
    expect(tracked.filter((file) => /(^|\/)\.(env|dev\.vars)/.test(file))).toEqual(['.dev.vars.example'])
    expect(tracked.filter((file) => /\.(mp4|mov|mkv|webm)$/i.test(file))).toEqual([])
    const values = readFileSync(join(root, '.dev.vars.example'), 'utf8').split('\n').filter((line) => /^\w+=/.test(line))
    expect(values).toEqual(['AUTH_SECRET=', 'DEV_MAILBOX_URL=', 'RESEND_API_KEY=', 'EMAIL_FROM=', 'GCP_PROJECT_ID=', 'GCP_CLIENT_EMAIL=', 'GCP_PRIVATE_KEY='])
  })

  it('배포 설정과 브라우저 코드에 비밀값 이름이 없다', () => {
    const names = /AUTH_SECRET|DEV_MAILBOX_URL|RESEND_API_KEY|GCP_PROJECT_ID|GCP_PRIVATE_KEY|GCP_CLIENT_EMAIL|API_TOKEN|VITE_\w*(SECRET|TOKEN|KEY)/
    for (const file of ['wrangler.jsonc', 'workers/maintenance/wrangler.jsonc', ...files('apps/web/src')]) {
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(names)
    }
  })

  it.each([undefined, '', 'short'])('AUTH_SECRET이 %j이면 로그인과 저장을 거절한다', async (secret) => {
    const { cookie } = await signIn(database.db, ME)
    const weak: TestEnv = { DB: database.db, DEV_MAILBOX_URL: mailbox.url, ...(secret !== undefined && { AUTH_SECRET: secret }) }
    for (const [method, path, options] of [...publicCalls, privateCalls[4]!]) {
      expect((await request(weak, method, path, { ...options, cookie })).status, path).toBe(503)
    }
    expect(await rows(database.db, 'SELECT * FROM login_codes')).toEqual([])
  })
})
