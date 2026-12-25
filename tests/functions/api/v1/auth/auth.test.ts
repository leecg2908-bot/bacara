import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequest as requestCode } from '../../../../../functions/api/v1/auth/code.ts'
import { onRequest as logout } from '../../../../../functions/api/v1/auth/logout.ts'
import { onRequest as verify } from '../../../../../functions/api/v1/auth/verify.ts'
import { onRequest as me } from '../../../../../functions/api/v1/me.ts'
import { generateCode } from '../../../../../functions/api/v1/_lib/crypto.ts'
import type { Database } from '../../../../../functions/api/v1/_lib/db.ts'
import { createEmailSender, parseSenderAddress } from '../../../../../functions/api/v1/_lib/email.ts'
import { call, migrate, openDatabase, reset, rows, SECRET, useUp, type TestEnv } from '../_lib/helpers.ts'
import { signIn } from '../_lib/signIn.ts'

let db: Database
let close: () => Promise<void>
let env: TestEnv
let mail: Array<{ to: string; code: string; expiresAt: number }>
const MAILBOX = 'http://127.0.0.1:8025/messages'
const EMAIL = 'user@example.com'
const OTHER = 'other@example.com'
const NOW = Date.UTC(2026, 11, 23)

beforeAll(async () => {
  ;({ db, close } = await openDatabase())
  await migrate(db)
})
afterAll(() => close())
beforeEach(async () => {
  await reset(db)
  env = { DB: db, AUTH_SECRET: SECRET, DEV_MAILBOX_URL: MAILBOX }
  mail = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input) !== MAILBOX) return real(input, init)
    mail.push(JSON.parse(String(init?.body)))
    return new Response(null, { status: 204 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const send = (email = EMAIL, options = {}) => call(requestCode, env, { method: 'POST', body: { email }, ...options })
const check = (code: string, email = EMAIL, options = {}) =>
  call(verify, env, { method: 'POST', body: { email, code }, ...options })
async function issue(email = EMAIL) {
  expect((await send(email)).status).toBe(200)
  return mail.at(-1)!.code
}
const wrong = (code: string) => (code === '000000' ? '000001' : '000000')
const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!
const errorOf = async (response: Response) => ((await response.json()) as { error: Record<string, unknown> }).error

describe('POST /api/v1/auth/code', () => {
  it('6자리 코드를 보내고 만료 시각을 돌려준다. 코드 원문은 DB와 로그, 응답에 없다', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')]
    const response = await send(' User@Example.com ')
    const [message] = mail

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ expiresAt: NOW + 600_000 })
    expect(message).toEqual({ to: EMAIL, code: expect.stringMatching(/^\d{6}$/), expiresAt: NOW + 600_000 })
    const dump = JSON.stringify([await rows(db, 'SELECT * FROM login_codes'), await rows(db, 'SELECT * FROM rate_limits')])
    expect(dump).not.toContain(message!.code)
    expect(dump).not.toContain(EMAIL)
    expect(dump).not.toContain('203.0.113.1')
    expect(text).not.toContain(message!.code)
    expect(logs.flatMap((spy) => spy.mock.calls)).toEqual([])
  })

  it('가입한 이메일과 가입하지 않은 이메일의 응답이 같다', async () => {
    await signIn(db, 'member@example.com')
    const shape = async (response: Response) => [response.status, [...response.headers], await response.text()]

    expect(await shape(await send('member@example.com'))).toEqual(await shape(await send('stranger@example.com')))
    expect(await rows(db, 'SELECT email FROM users')).toHaveLength(1)
  })

  it('새 코드를 보내면 이전 코드는 쓸 수 없다', async () => {
    const first = await issue()
    let second = await issue()
    while (second === first) second = await issue()

    expect((await check(first)).status).toBe(400)
    expect((await check(second)).status).toBe(200)
  })

  it('두 사람이 함께 코드를 받아도 저마다 자기 코드로 로그인한다', async () => {
    const [mine, theirs] = [await issue(), await issue(OTHER)]
    expect((await check(mine)).status).toBe(200)
    expect((await check(theirs, OTHER)).status).toBe(200)
  })

  it('한 사람에게 메일을 보내지 못해도 다른 사람의 코드는 남는다', async () => {
    const code = await issue()
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('down'))
    expect((await send(OTHER)).status).toBe(503)
    expect((await check(code)).status).toBe(200)
  })

  it('새 코드의 발송에 실패하면 이미 받은 코드로 로그인할 수 있다', async () => {
    const code = await issue()
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('down'))

    expect((await send()).status).toBe(503)
    expect(await rows(db, 'SELECT email_hash FROM login_codes')).toHaveLength(1)
    expect((await check(code)).status).toBe(200)
  })

  it('보낼 때마다 만료된 코드와 24시간이 지난 제한 기록을 지운다', async () => {
    const [expired, nextDay] = [NOW + 600_000, NOW + 86_400_000]
    await issue()
    vi.setSystemTime(expired)
    await issue(OTHER)
    expect(await rows(db, 'SELECT created_at FROM login_codes')).toEqual([{ created_at: expired }])
    vi.setSystemTime(nextDay)
    await issue('third@example.com')
    const windows = await rows<{ window_started_at: number }>(db, 'SELECT window_started_at FROM rate_limits ORDER BY window_started_at')
    expect(windows.map((row) => row.window_started_at)).toEqual([expired, nextDay, nextDay])
  })

  it.each([
    {}, { email: 'a' }, { email: 'a@b' }, { email: 'é@example.com' }, { email: 1 }, { email: EMAIL, extra: 1 }, [EMAIL],
    // 메일 서비스에 따라 다른 주소나 여러 주소로 읽을 수 있는 모양
    { email: `x<${EMAIL}>` }, { email: 'a,b@example.com' }, { email: `${EMAIL},other@example.com` }, { email: `${EMAIL};other@example.com` }, { email: `"a b"@example.com` },
    { email: 'a@b@example.com' }, { email: '.a@example.com' }, { email: 'a..b@example.com' }, { email: 'a@-example.com' }, { email: 'a@example..com' },
    { email: `${'a'.repeat(65)}@example.com` }, { email: `a@${'b'.repeat(64)}.com` },
  ])(
    '잘못된 본문 %j는 400',
    async (body) => {
      const response = await call(requestCode, env, { method: 'POST', body })
      expect(response.status).toBe(400)
      expect((await errorOf(response)).code).toBe('INVALID_REQUEST')
    },
  )

  it.each(["o'brien+road.map_2@mail-1.example.co.kr", 'a@xn--9t4b11yi5a.com', `${'a'.repeat(64)}@example.com`])('쓰이는 모양의 주소 %s는 받는다', async (email) => {
    expect((await send(email)).status).toBe(200)
    expect(mail.at(-1)?.to).toBe(email)
  })

  it('메일 발송기나 비밀값이 없으면 503이고 아무것도 저장하지 않는다', async () => {
    for (const [override, code] of [
      [{ DEV_MAILBOX_URL: undefined }, 'EMAIL_UNAVAILABLE'],
      [{ DEV_MAILBOX_URL: 'https://mail.example.com/' }, 'EMAIL_UNAVAILABLE'],
      [{ AUTH_SECRET: undefined }, 'NOT_CONFIGURED'],
      [{ AUTH_SECRET: 'short' }, 'NOT_CONFIGURED'],
    ] as const) {
      const response = await call(requestCode, { ...env, ...override }, { method: 'POST', body: { email: EMAIL } })
      expect(response.status).toBe(503)
      expect((await errorOf(response)).code).toBe(code)
    }
    expect(await rows(db, 'SELECT * FROM login_codes')).toEqual([])
    expect(mail).toEqual([])
  })

  it('발송에 실패하면 503이고 코드를 남기지 않으며 내부 내용을 알리지 않는다', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error('secret-internal-detail'))
    const response = await send()

    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('secret-internal-detail')
    expect(await rows(db, 'SELECT * FROM login_codes')).toEqual([])
  })

  it('이메일마다 1시간에 5번. 동시에 보내도 넘지 않고 Retry-After를 준다', async () => {
    const responses = await Promise.all(Array.from({ length: 12 }, (_, i) => send(EMAIL, { ip: `198.51.100.${i}` })))

    expect(responses.filter((r) => r.status === 200)).toHaveLength(5)
    const blocked = responses.filter((r) => r.status === 429)
    expect(blocked).toHaveLength(7)
    expect(blocked[0]!.headers.get('retry-after')).toBe('3600')
    expect((await errorOf(blocked[0]!)).code).toBe('RATE_LIMITED')
    expect(mail).toHaveLength(5)

    vi.setSystemTime(NOW + 3_600_000)
    expect((await send()).status).toBe(200)
  })

  it('IP마다 1시간에 20번. 막힌 IP는 다른 사람의 이메일 한도를 쓰지 않는다', async () => {
    await useUp(db, 'ip:203.0.113.1', 'code-request', 17)
    const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => send(`u${i}@example.com`)))
    expect(responses.filter((r) => r.status === 200)).toHaveLength(3)

    for (let i = 0; i < 6; i++) expect((await send(EMAIL)).status).toBe(429)
    expect((await send(EMAIL, { ip: '198.51.100.9' })).status).toBe(200)
  })

  it('cf-connecting-ip가 없으면 모두 한 묶음(unknown)으로 세어, 구성 실수가 조용히 제한을 푸는 대신 걸리게 한다', async () => {
    await useUp(db, 'ip:unknown', 'code-request', 20)
    // 주소를 모르는 요청은 서로 다른 사람이라도 같은 한도를 나눠 쓴다. Cloudflare 밖 구성에서는 의도된 동작이다.
    expect((await send(EMAIL, { ip: null })).status).toBe(429)
    expect((await send('stranger@example.com', { ip: null })).status).toBe(429)
    // 주소가 붙은 요청은 영향을 받지 않는다.
    expect((await send(EMAIL)).status).toBe(200)
  })

  it('IPv6는 한 사람이 통째로 받는 앞 64비트를 묶어 센다', async () => {
    await useUp(db, 'ip:2001:db8:0:a', 'code-request', 20)
    for (const ip of ['2001:db8:0:a::1', '2001:0DB8:0000:000a:ffff::9', '2001:db8:0:a:1:2:3:4']) expect((await send(EMAIL, { ip })).status, ip).toBe(429)
    for (const ip of ['2001:db8:0:b::1', '2001:db8::a', '::ffff:203.0.113.7']) expect((await send(`u${ip.length}@example.com`, { ip })).status, ip).toBe(200)
    // IPv4를 IPv6로 적은 주소(점 표기와 16진수 표기 모두)는 IPv4와 같은 사람이다.
    expect((await send('hex7@example.com', { ip: '::ffff:cb00:7107' })).status).toBe(200)
    await useUp(db, 'ip:203.0.113.8', 'code-request', 20)
    expect((await send(EMAIL, { ip: '::ffff:203.0.113.8' })).status).toBe(429)
    expect((await send(EMAIL, { ip: '::ffff:cb00:7108' })).status).toBe(429)
    expect((await send(EMAIL, { ip: '0:0:0:0:0:ffff:cb00:7108' })).status).toBe(429)
  })
})

describe('POST /api/v1/auth/verify', () => {
  it('맞는 코드면 사용자와 30일 세션을 만들고 안전한 쿠키를 준다', async () => {
    const response = await check(await issue())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: expect.stringMatching(/^[0-9a-f]{64}$/) as string, email: EMAIL, locale: 'ko', plan: 'free' })
    const attributes = response.headers.get('set-cookie')!.split('; ')
    expect(attributes[0]).toMatch(/^__Host-session=[A-Za-z0-9_-]{43}$/)
    expect(attributes.slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=2592000', 'Path=/', 'SameSite=Lax', 'Secure'])
    const [session] = await rows(db, 'SELECT * FROM sessions')
    expect(session).toMatchObject({ client: 'web', expires_at: NOW + 2_592_000_000 })
    expect(JSON.stringify(session)).not.toContain(attributes[0]!.split('=')[1])
  })

  it('안드로이드 클라이언트는 Keystore 보관용 Bearer 토큰을 받고 웹 쿠키와 섞어 쓸 수 없다', async () => {
    const code = await issue()
    const response = await check(code, EMAIL, { headers: { 'x-scoreboard-client': 'android' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toBeNull()
    const token = response.headers.get('x-session-token')!
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const [session] = await rows(db, 'SELECT * FROM sessions')
    expect(session).toMatchObject({ client: 'android', expires_at: NOW + 2_592_000_000 })

    // Bearer로는 인증되지만 웹 쿠키로 바꿔 보내면 client가 달라 거절된다.
    expect((await call(me, env, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200)
    expect((await call(me, env, { cookie: `__Host-session=${token}` })).status).toBe(401)

    const out = await call(logout, env, { method: 'POST', body: {}, headers: { authorization: `Bearer ${token}` } })
    expect(out.status).toBe(204)
    expect(out.headers.get('set-cookie')).toBeNull()
    expect((await call(me, env, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
  })

  it('로그인할 때마다 새 세션이고, 보낸 이전 세션은 없앤다', async () => {
    const first = cookieOf(await check(await issue()))
    const other = cookieOf(await check(await issue()))
    const third = cookieOf(await check(await issue(), EMAIL, { cookie: first }))

    expect(new Set([first, other, third]).size).toBe(3)
    expect(await rows(db, 'SELECT * FROM sessions')).toHaveLength(2)
    expect(await rows(db, 'SELECT * FROM users')).toHaveLength(1)
  })

  it('여러 사람이 번갈아 로그인해도 저마다 자기 계정의 세션을 받는다', async () => {
    const people = [EMAIL, OTHER, EMAIL]
    for (const email of people) expect((await check(await issue(email), email)).status).toBe(200)
    const sessions = await rows<{ email: string }>(db, 'SELECT email FROM sessions JOIN users ON users.id = sessions.user_id')
    expect(sessions.map((row) => row.email).sort()).toEqual(people.sort())
  })

  it('로그인할 때 만료된 세션을 지운다', async () => {
    await signIn(db, OTHER)
    const expired = NOW + 2_592_000_000
    vi.setSystemTime(expired)
    expect((await check(await issue())).status).toBe(200)
    expect(await rows(db, 'SELECT created_at FROM sessions')).toEqual([{ created_at: expired }])
  })

  it('틀릴 때마다 남은 횟수를 알리고 5회 뒤에는 맞는 코드도 거절한다', async () => {
    const code = await issue()
    for (const remaining of [4, 3, 2, 1, 0]) {
      const response = await check(wrong(code))
      expect(response.status).toBe(400)
      expect(await errorOf(response)).toMatchObject({ code: 'INVALID_CODE', attemptsRemaining: remaining })
    }
    const response = await check(code)
    expect(response.status).toBe(400)
    expect(await errorOf(response)).toMatchObject({ code: 'CODE_UNAVAILABLE', attemptsRemaining: 0 })
    expect(await rows(db, 'SELECT * FROM sessions')).toEqual([])
  })

  it('틀린 코드를 동시에 보내도 5번까지만 비교한다', async () => {
    const code = await issue()
    const responses = await Promise.all(Array.from({ length: 9 }, () => check(wrong(code))))
    const errors = await Promise.all(responses.map(errorOf))

    expect(errors.filter((e) => e.code === 'INVALID_CODE')).toHaveLength(5)
    expect(errors.filter((e) => e.code === 'CODE_UNAVAILABLE')).toHaveLength(4)
    expect(await rows(db, 'SELECT attempts FROM login_codes')).toEqual([{ attempts: 5 }])
    expect((await check(code)).status).toBe(400)
  })

  it('같은 코드를 동시에 보내도 세션은 하나만 생긴다', async () => {
    const code = await issue()
    const responses = await Promise.all(Array.from({ length: 5 }, () => check(code)))

    expect(responses.filter((r) => r.status === 200)).toHaveLength(1)
    expect(await rows(db, 'SELECT * FROM sessions')).toHaveLength(1)
  })

  it('10분이 지난 코드, 요청하지 않은 이메일은 쓸 수 없다', async () => {
    const code = await issue()
    expect((await errorOf(await check(code, 'other@example.com'))).code).toBe('CODE_UNAVAILABLE')
    vi.setSystemTime(NOW + 600_000)
    expect((await errorOf(await check(code))).code).toBe('CODE_UNAVAILABLE')
  })

  it('이메일마다 15분에 10번으로 제한한다', async () => {
    const responses = await Promise.all(Array.from({ length: 14 }, (_, i) => check('000000', EMAIL, { ip: `198.51.100.${i}` })))
    const blocked = responses.filter((r) => r.status === 429)

    expect(blocked).toHaveLength(4)
    expect(blocked[0]!.headers.get('retry-after')).toBe('900')
  })

  it('IP마다 15분에 30번으로 제한한다', async () => {
    await useUp(db, 'ip:203.0.113.1', 'code-verify', 28)
    const responses = await Promise.all(Array.from({ length: 5 }, (_, i) => check('000000', `u${i}@example.com`)))
    expect(responses.filter((r) => r.status === 429)).toHaveLength(3)
  })

  it.each([{ email: EMAIL }, { email: EMAIL, code: 123456 }, { email: EMAIL, code: '12345' }, { email: EMAIL, code: '123456 ' }])(
    '잘못된 본문 %j는 400이고 시도 횟수를 쓰지 않는다',
    async (body) => {
      await issue()
      const response = await call(verify, env, { method: 'POST', body })
      expect((await errorOf(response)).code).toBe('INVALID_REQUEST')
      expect(await rows(db, 'SELECT attempts FROM login_codes')).toEqual([{ attempts: 0 }])
    },
  )
})

describe('POST /api/v1/auth/logout', () => {
  const out = (cookie: string | undefined, body: unknown = {}) => call(logout, env, { method: 'POST', body, cookie })

  it('현재 세션만 지우고 쿠키를 만료시킨다', async () => {
    const first = await signIn(db, EMAIL)
    await signIn(db, EMAIL)
    const response = await out(first.cookie)

    expect(response.status).toBe(204)
    expect(response.headers.get('set-cookie')).toContain('__Host-session=; ')
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
    expect(await rows(db, 'SELECT * FROM sessions')).toHaveLength(1)
    expect((await out(first.cookie)).status).toBe(401)
  })

  it('all이면 내 모든 기기의 세션만 지운다', async () => {
    const mine = await signIn(db, EMAIL)
    await signIn(db, EMAIL)
    const other = await signIn(db, 'other@example.com')

    expect((await out(mine.cookie, { all: true })).status).toBe(204)
    expect(await rows(db, 'SELECT user_id FROM sessions')).toEqual([{ user_id: other.userId }])
  })

  it('세션이 없거나 만료됐으면 401', async () => {
    const mine = await signIn(db, EMAIL)
    expect((await out(undefined)).status).toBe(401)
    expect((await out('__Host-session=nonsense')).status).toBe(401)
    vi.setSystemTime(NOW + 2_592_000_000)
    expect((await out(mine.cookie)).status).toBe(401)
  })
})

describe('공통 요청 검사', () => {
  const routes = [
    ['code', requestCode],
    ['verify', verify],
    ['logout', logout],
  ] as const

  it.each(routes)('%s: Origin이 다르거나 없으면 403', async (_, handler) => {
    for (const origin of ['https://evil.example', 'http://app.example', 'null', null]) {
      const response = await call(handler, env, { method: 'POST', body: {}, origin })
      expect(response.status).toBe(403)
      expect((await errorOf(response)).code).toBe('FORBIDDEN_ORIGIN')
    }
  })

  it.each(routes)('%s: POST가 아니면 405', async (_, handler) => {
    for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await call(handler, env, { method })
      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe('POST')
      expect((await errorOf(response)).code).toBe('METHOD_NOT_ALLOWED')
    }
  })

  it('JSON이 아니면 415 또는 400, 크면 413', async () => {
    const post = (options: object) => call(requestCode, env, { method: 'POST', ...options })

    expect((await post({ raw: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(415)
    expect((await errorOf(await post({ raw: '{' }))).code).toBe('INVALID_JSON')
    expect((await post({ raw: JSON.stringify({ email: 'x'.repeat(5000) }) })).status).toBe(413)
  })

  it('예상하지 못한 오류는 내부 내용 없이 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      ...env,
      DB: {
        prepare: () => {
          throw new Error('SQL secret detail')
        },
        batch: db.batch,
      },
    }
    const response = await call(requestCode, broken, { method: 'POST', body: { email: EMAIL } })

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: { code: 'INTERNAL', message: expect.any(String) } })
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail')
  })
})

describe('코드 생성과 개발용 발송기', () => {
  it('치우친 구간의 난수는 버리고 다시 뽑는다', () => {
    const values = [4_294_000_000, 0xffffffff, 4_293_999_999, 7]
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      ;(array as Uint32Array)[0] = values.shift()!
      return array
    })

    expect(generateCode()).toBe('999999')
    expect(generateCode()).toBe('000007')
  })

  it.each(['http://127.0.0.1:1/x', 'http://localhost:8025'])('%s는 허용', (url) => {
    expect(createEmailSender({ DEV_MAILBOX_URL: url })).not.toBeNull()
  })

  it.each([
    undefined,
    '',
    'not a url',
    'https://example.com',
    'http://127.0.0.1.example.com',
    'http://localhost.example.com',
    'http://127.0.0.1@example.com',
    'ftp://localhost',
  ])('%s는 거절', (url) => {
    expect(createEmailSender({ DEV_MAILBOX_URL: url })).toBeNull()
  })

  it('리디렉션을 따라가지 않고 오류 응답은 실패로 본다', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response(null, { status: 307 }))
    const sender = createEmailSender({ DEV_MAILBOX_URL: MAILBOX })!

    await expect(sender.send({ to: EMAIL, code: '000000', expiresAt: 1 })).rejects.toThrow()
    expect(vi.mocked(globalThis.fetch).mock.calls[0]![1]).toMatchObject({ redirect: 'manual' })
  })

  it('Resend 발송기: 올바른 API 키와 발신 주소가 있을 때만 작동하며 로그인 코드를 보낸다', async () => {
    expect(parseSenderAddress('noreply@example.com')).toBe('noreply@example.com')
    expect(parseSenderAddress('Scoreboard <NoReply@Example.com>')).toBe('Scoreboard <noreply@example.com>')
    for (const bad of [undefined, '', 'invalid', 'a@b.co\r\nBcc:evil@x.co', 'a@b.co,c@d.co', '"Name" <a@b.co>', '<a@b.co>']) {
      expect(parseSenderAddress(bad), String(bad)).toBeNull()
    }
    expect(createEmailSender({ RESEND_API_KEY: 'short', EMAIL_FROM: 'noreply@example.com' })).toBeNull()
    expect(createEmailSender({ RESEND_API_KEY: 're_valid_api_key_123456', EMAIL_FROM: 'bad' })).toBeNull()

    vi.mocked(globalThis.fetch).mockResolvedValue(Response.json({ id: 'mail_1' }, { status: 200 }))
    const response = await call(
      requestCode,
      { DB: db, AUTH_SECRET: SECRET, RESEND_API_KEY: 're_valid_api_key_123456', EMAIL_FROM: 'Scoreboard <noreply@example.com>' },
      { method: 'POST', body: { email: EMAIL } },
    )
    expect(response.status).toBe(200)
    const [target, init] = vi.mocked(globalThis.fetch).mock.calls[0]!
    expect(target).toBe('https://api.resend.com/emails')
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'manual',
      headers: { authorization: 'Bearer re_valid_api_key_123456', 'content-type': 'application/json' },
    })
    const sent = JSON.parse(String(init?.body)) as { from: string; to: string[]; subject: string; text: string }
    expect(sent.from).toBe('Scoreboard <noreply@example.com>')
    expect(sent.to).toEqual([EMAIL])
    expect(sent.text).toMatch(/로그인 코드: \d{6}/)
  })
})
