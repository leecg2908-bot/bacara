import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../../../functions/api/v1/_lib/db.ts'
import { resetAccessTokenCache } from '../../../../functions/api/v1/_lib/gcpAuth.ts'
import { onRequest as decision } from '../../../../functions/api/v1/decision.ts'
import { call, migrate, openDatabase, ORIGIN, reset, SECRET, useUp, type TestEnv } from './_lib/helpers.ts'
import { signIn } from './_lib/signIn.ts'

let db: Database
let close: () => Promise<void>
let env: TestEnv
let privateKey: string

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DECISIONS_URL = 'https://aiplatform.googleapis.com/v1beta1/projects/test-project/locations/global/decisions'

async function makePem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const body = btoa(String.fromCharCode(...der)).match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`
}

beforeAll(async () => {
  ;({ db, close } = await openDatabase())
  await migrate(db)
  privateKey = await makePem()
})
afterAll(() => close())
beforeEach(async () => {
  await reset(db)
  resetAccessTokenCache()
  env = {
    DB: db,
    AUTH_SECRET: SECRET,
    GCP_PROJECT_ID: 'test-project',
    GCP_CLIENT_EMAIL: 'svc@test-project.iam.gserviceaccount.com',
    // 환경 변수에서는 개행이 \n 두 글자로 들어온다.
    GCP_PRIVATE_KEY: privateKey.replaceAll('\n', '\\n'),
  }
})
afterEach(() => vi.unstubAllGlobals())

const choice = (value: string, confidence = 0.995) => ({ choice: value, probabilities: {}, confidence })
const noul = (value: boolean, confidence = 0.995) => ({ type: 'noul', noul: value ? 0.99 : 0.01, confidence })
const answers = (overrides: Record<string, unknown> = {}) => ({
  answers: {
    player_card_1: choice('four'), player_card_2: choice('five'), banker_card_1: choice('ace'), banker_card_2: choice('two'),
    player_third: noul(false), banker_third: noul(false), player_card_3: choice('king', 0.2), banker_card_3: choice('king', 0.2),
    declared_winner: choice('player'), player_pair: noul(false), banker_pair: noul(false), new_shoe: noul(false),
    ...overrides,
  },
})

interface Upstream {
  token?: () => Response | Promise<Response>
  decisions?: () => Response | Promise<Response>
}
function stubUpstream({ token, decisions }: Upstream = {}) {
  const fetchMock = vi.fn(async (url: string | URL | Request, ...[,]: [init?: RequestInit]) => {
    const target = String(url)
    if (target === TOKEN_URL) return token ? token() : Response.json({ access_token: 'tok-1', expires_in: 3600 })
    if (target === DECISIONS_URL) return decisions ? decisions() : Response.json(answers())
    throw new Error(`unexpected fetch ${target}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const CLIP = btoa('fake-video-bytes!!')
/** 브라우저처럼 본문의 크기를 함께 보낸다. */
const post = (cookie: string | undefined, body: unknown, length = JSON.stringify(body).length) =>
  call(decision, env, { method: 'POST', url: '/decision', body, headers: { 'content-length': String(length) }, ...(cookie === undefined ? {} : { cookie }) })
const okBody = { clip: CLIP, mimeType: 'video/mp4' }
const codeOf = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code

describe('/api/v1/decision', () => {
  it('클립을 Decision 2에 보내고 인식 결과와 판정을 돌려준다', async () => {
    const fetchMock = stubUpstream()
    const { cookie } = await signIn(db, 'a@example.com')

    const response = await post(cookie, okBody)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      verdict: 'accept',
      recognition: { cards: [4, 1, 5, 2], winner: 'player', consistent: true },
    })

    const [tokenCall, decisionCall] = fetchMock.mock.calls
    const form = new URLSearchParams(String(tokenCall?.[1]?.body))
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [header, claims, signature] = form.get('assertion')!.split('.')
    expect(JSON.parse(atob(header!))).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(atob(claims!.replaceAll('-', '+').replaceAll('_', '/')))).toMatchObject({
      iss: 'svc@test-project.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: TOKEN_URL,
    })
    expect(signature!.length).toBeGreaterThan(300)

    expect((decisionCall?.[1]?.headers as Record<string, string>).authorization).toBe('Bearer tok-1')
    const sent = (await new Response(decisionCall?.[1]?.body).json()) as { model: string; input: unknown[]; questions: Record<string, unknown> }
    expect(sent.model).toBe('gemini-decision-2')
    expect(sent.input).toEqual([{ type: 'video', data: CLIP, mime_type: 'video/mp4' }])
    expect(Object.keys(sent.questions)).toHaveLength(12)
  })

  it('Google에 보낼 때 클립을 한 벌만 들고 있다', async () => {
    setFlagsFromString('--expose_gc')
    const collect = runInNewContext('gc') as () => void
    const held = async () => {
      // 한 번으로는 앞선 시험이 남긴 버퍼가 다 치워지지 않는다.
      for (let round = 0; round < 3; round += 1) {
        collect()
        await new Promise((resolve) => setImmediate(resolve))
      }
      const { heapUsed, external } = process.memoryUsage()
      return heapUsed + external
    }
    const { cookie } = await signIn(db, 'a@example.com')
    // 토큰을 미리 받아 둔다. 토큰 발급이 쓰는 정규식은 클립 검사 정규식이 붙든 문자열을 풀어 문제를 가린다.
    stubUpstream()
    expect((await post(cookie, okBody)).status).toBe(200)
    const encoder = new TextEncoder()
    const piece = encoder.encode('AAAA'.repeat(16 * 1024))
    const pieces = 320
    const clipLength = piece.length * pieces
    // 시험이 본문을 통째로 들고 있으면 함께 세어지므로 조각을 흘려 넣는다.
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent === 0) controller.enqueue(encoder.encode('{"clip":"'))
        if (sent < pieces) controller.enqueue(piece.slice())
        else {
          controller.enqueue(encoder.encode('","mimeType":"video/mp4"}'))
          controller.close()
        }
        sent += 1
      },
    })
    let during = 0
    let received = 0
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      during = await held()
      const { input } = (await new Response(init.body).json()) as { input: { data: string }[] }
      received = input[0]!.data.length
      return Response.json(answers())
    })
    const request = new Request(`${ORIGIN}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.1', origin: ORIGIN, cookie },
      body,
      duplex: 'half',
    } as RequestInit)
    const before = await held()
    const response = await decision({ request, env, params: {} })
    expect(response.status).toBe(200)
    expect(received).toBe(clipLength)
    expect((during - before) / clipLength).toBeLessThan(1.5)
  })

  it('액세스 토큰을 재사용하고 동시 요청에서도 한 번만 발급하며 키가 바뀌면 다시 발급한다', async () => {
    const fetchMock = stubUpstream()
    const { cookie } = await signIn(db, 'a@example.com')
    const [first, second, third] = await Promise.all([post(cookie, okBody), post(cookie, okBody), post(cookie, okBody)])
    expect([first.status, second.status, third.status]).toEqual([200, 200, 200])
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === TOKEN_URL)).toHaveLength(1)

    // 따옴표로 감싼 새 비밀키로 바꾸면 이전 캐시를 쓰지 않고 다시 발급한다.
    const secondKey = await makePem()
    env = { ...env, GCP_PRIVATE_KEY: `"${secondKey.replaceAll('\n', '\\n')}"` }
    expect((await post(cookie, okBody)).status).toBe(200)
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === TOKEN_URL)).toHaveLength(2)
  })

  it('신뢰도가 애매하면 ask, 낮으면 reject', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    stubUpstream({ decisions: () => Response.json(answers({ player_card_1: choice('four', 0.95) })) })
    expect(await (await post(cookie, okBody)).json()).toMatchObject({ verdict: 'ask' })
    stubUpstream({ decisions: () => Response.json(answers({ player_card_1: choice('four', 0.5) })) })
    expect(await (await post(cookie, okBody)).json()).toMatchObject({ verdict: 'reject' })
  })

  it('로그인하지 않으면 401', async () => {
    expect((await post(undefined, okBody)).status).toBe(401)
  })

  it.each(['GCP_PROJECT_ID', 'GCP_CLIENT_EMAIL', 'GCP_PRIVATE_KEY'] as const)('%s가 없는 서버는 DB도 Google도 부르지 않고 503', async (name) => {
    const fetchMock = stubUpstream()
    const { cookie } = await signIn(db, 'a@example.com')
    const prepare = vi.fn()
    env = { ...env, DB: { prepare, batch: vi.fn() }, [name]: '' }
    for (const session of [cookie, undefined]) {
      const response = await post(session, okBody)
      expect(response.status).toBe(503)
      expect(await codeOf(response)).toBe('NOT_CONFIGURED')
    }
    expect(prepare).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('잘못된 본문은 400', async () => {
    stubUpstream()
    const { cookie } = await signIn(db, 'a@example.com')
    for (const body of [
      {}, { clip: CLIP }, { clip: '', mimeType: 'video/mp4' }, { clip: 'abc', mimeType: 'video/mp4' },
      { clip: 'ab!d', mimeType: 'video/mp4' }, { clip: CLIP, mimeType: 'image/png' }, { clip: 5, mimeType: 'video/mp4' },
      { ...okBody, extra: 1 },
    ]) {
      expect((await post(cookie, body)).status, JSON.stringify(body)).toBe(400)
    }
  })

  it('토큰 교환이나 모델 호출이 실패하면 502', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    stubUpstream({ token: () => new Response('denied', { status: 401 }) })
    expect(await codeOf(await post(cookie, okBody))).toBe('DECISION_UNAVAILABLE')

    resetAccessTokenCache()
    stubUpstream({ decisions: () => new Response('boom', { status: 500 }) })
    expect((await post(cookie, okBody)).status).toBe(502)

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('network'))))
    resetAccessTokenCache()
    expect((await post(cookie, okBody)).status).toBe(502)
  })

  it('깨진 비밀키는 502이고 키 내용이 응답에 없다', async () => {
    env = { ...env, GCP_PRIVATE_KEY: 'not a key' }
    stubUpstream()
    const { cookie } = await signIn(db, 'a@example.com')
    const response = await post(cookie, okBody)
    expect(response.status).toBe(502)
    expect(JSON.stringify(await response.json())).not.toContain('not a key')
  })

  it('모델 답이 카드 룰에 어긋나면 502', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    stubUpstream({ decisions: () => Response.json(answers({ player_third: noul(true), player_card_3: choice('two') })) })
    expect((await post(cookie, okBody)).status).toBe(502)
    stubUpstream({ decisions: () => Response.json({ answers: {} }) })
    expect((await post(cookie, okBody)).status).toBe(502)
  })

  describe('동시에 온 큰 요청', () => {
    const LARGEST = 36 * 1024 * 1024
    /** Google이 답하지 않는 동안의 요청들. answer를 부르면 모두 답한다. */
    function stubWaiting() {
      let answer = () => {}
      const waiting = new Promise<void>((resolve) => (answer = resolve))
      const fetchMock = stubUpstream({ decisions: () => waiting.then(() => Response.json(answers())) })
      const asked = () => fetchMock.mock.calls.filter(([url]) => String(url) === DECISIONS_URL).length
      return { answer, asked }
    }
    afterEach(() => vi.useRealTimers())

    it('가장 큰 요청 둘까지만 함께 다루고, 넘으면 본문을 읽지 않고 429. 끝나면 다시 받는다', async () => {
      const { cookie } = await signIn(db, 'a@example.com')
      const { answer, asked } = stubWaiting()
      const first = [post(cookie, okBody, LARGEST), post(cookie, okBody, LARGEST)]
      await expect.poll(asked).toBe(2)
      for (const length of [LARGEST, 1_000]) {
        const refused = await post(cookie, okBody, length)
        expect(refused.status).toBe(429)
        expect(refused.headers.get('retry-after')).toBe('10')
        expect(await codeOf(refused)).toBe('RATE_LIMITED')
      }
      answer()
      expect((await Promise.all(first)).map(({ status }) => status)).toEqual([200, 200])
      expect((await post(cookie, okBody, LARGEST)).status).toBe(200)
      expect(asked()).toBe(3)
    })

    it('작은 요청은 여럿이 함께 와도 받는다', async () => {
      const { cookie } = await signIn(db, 'a@example.com')
      const { answer, asked } = stubWaiting()
      const all = Array.from({ length: 6 }, () => post(cookie, okBody, LARGEST / 3))
      await expect.poll(asked).toBe(6)
      answer()
      expect((await Promise.all(all)).map(({ status }) => status)).toEqual(new Array(6).fill(200))
    })

    it('크기를 알리지 않은 요청은 가장 큰 것으로 센다', async () => {
      const { cookie } = await signIn(db, 'a@example.com')
      const { answer, asked } = stubWaiting()
      const unknown = () => call(decision, env, { method: 'POST', url: '/decision', body: okBody, cookie })
      const first = [unknown(), unknown()]
      await expect.poll(asked).toBe(2)
      expect((await unknown()).status).toBe(429)
      answer()
      await Promise.all(first)
    })

    it('실패한 요청도 자리를 놓는다', async () => {
      const { cookie } = await signIn(db, 'a@example.com')
      stubUpstream({ decisions: () => new Response('', { status: 500 }) })
      for (let count = 0; count < 3; count += 1) expect((await post(cookie, { clip: '!' }, LARGEST)).status).toBe(400)
      for (let count = 0; count < 3; count += 1) expect((await post(cookie, okBody, LARGEST)).status).toBe(502)
      stubUpstream()
      expect((await post(cookie, okBody, LARGEST)).status).toBe(200)
    })

    it('접속이 끊겨 끝나지 않은 요청은 2분 뒤부터 세지 않는다', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { cookie } = await signIn(db, 'a@example.com')
      const { answer, asked } = stubWaiting()
      const cut = [post(cookie, okBody, LARGEST), post(cookie, okBody, LARGEST)]
      await expect.poll(asked).toBe(2)
      vi.setSystemTime(Date.now() + 119_000)
      expect((await post(cookie, okBody)).status).toBe(429)
      vi.setSystemTime(Date.now() + 1_000)
      const next = post(cookie, okBody)
      await expect.poll(asked).toBe(3)
      answer()
      expect((await next).status).toBe(200)
      await Promise.all(cut)
    })

    it('알린 크기가 상한을 넘거나 실제 본문이 알린 것보다 크면 413', async () => {
      const fetchMock = stubUpstream()
      const { cookie } = await signIn(db, 'a@example.com')
      expect((await post(cookie, okBody, LARGEST + 1)).status).toBe(413)
      expect((await post(cookie, okBody, 10)).status).toBe(413)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  it('분당 30회를 넘으면 429', async () => {
    stubUpstream()
    const { userId, cookie } = await signIn(db, 'a@example.com')
    await useUp(db, `user:${userId}`, 'predict', 30)
    const response = await post(cookie, okBody)
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})
