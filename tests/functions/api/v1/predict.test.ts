import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../../../functions/api/v1/_lib/db.ts'
import { extractProbabilities, onRequest as predict } from '../../../../functions/api/v1/predict.ts'
import { call, migrate, openDatabase, reset, SECRET, useUp, type TestEnv } from './_lib/helpers.ts'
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
  env = { DB: db, AUTH_SECRET: SECRET, GOOGLE_API_KEY: 'test-google-key' }
})
afterEach(() => vi.unstubAllGlobals())

const geminiResponse = (text: string, ok = true) =>
  new Response(ok ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) : 'upstream error', {
    status: ok ? 200 : 500,
    headers: { 'content-type': 'application/json' },
  })

const post = (cookie: string | undefined, body: unknown) =>
  call(predict, env, { method: 'POST', url: '/predict', body, ...(cookie === undefined ? {} : { cookie }) })

describe('/api/v1/predict', () => {
  it('모델이 돌려준 확률을 검증하고 내보낸다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse('{"banker":0.46,"player":0.44,"tie":0.10}')))
    const { cookie } = await signIn(db, 'a@example.com')

    const response = await post(cookie, { winners: ['banker', 'player', 'banker'] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ probabilities: { banker: 0.46, player: 0.44, tie: 0.1 } })

    const request = (vi.mocked(fetch).mock.calls[0] ?? [])[1]
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('key=test-google-key')
    const sent = JSON.parse(String(request?.body ?? '{}')) as { contents: { parts: { text: string }[] }[] }
    expect(sent.contents[0]?.parts[0]?.text).toContain('["banker","player","banker"]')
  })

  it('로그인하지 않으면 401', async () => {
    const response = await post(undefined, { winners: ['banker'] })
    expect(response.status).toBe(401)
  })

  it('GOOGLE_API_KEY가 없으면 503', async () => {
    env = { DB: db, AUTH_SECRET: SECRET }
    const { cookie } = await signIn(db, 'a@example.com')
    const response = await post(cookie, { winners: ['banker'] })
    expect(response.status).toBe(503)
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('NOT_CONFIGURED')
  })

  it('승자가 아닌 값, 배열이 아닌 값, 500판 초과는 400', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    expect((await post(cookie, { winners: ['banker', 'dragon'] })).status).toBe(400)
    expect((await post(cookie, { winners: 'banker' })).status).toBe(400)
    expect((await post(cookie, { winners: Array(501).fill('banker') })).status).toBe(400)
    expect((await post(cookie, { winners: ['banker'], extra: 1 })).status).toBe(400)
  })

  it('모델이 실패하거나 확률이 아닌 값을 돌려주면 502', async () => {
    const { cookie } = await signIn(db, 'a@example.com')
    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse('잘 모르겠습니다', true)))
    expect((await post(cookie, { winners: ['banker'] })).status).toBe(502)

    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse('', false)))
    expect((await post(cookie, { winners: ['banker'] })).status).toBe(502)

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('network'))))
    expect((await post(cookie, { winners: ['banker'] })).status).toBe(502)
  })

  it('분당 30회를 넘으면 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse('{"banker":0.46,"player":0.44,"tie":0.1}')))
    const { userId, cookie } = await signIn(db, 'a@example.com')
    await useUp(db, `user:${userId}`, 'predict', 30)
    const response = await post(cookie, { winners: ['banker'] })
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('extractProbabilities', () => {
  it('문장 속 JSON 객체도 읽고 합을 1로 고른다', () => {
    expect(extractProbabilities('추정치는 {"banker":4,"player":4,"tie":2} 입니다')).toEqual({ banker: 0.4, player: 0.4, tie: 0.2 })
  })

  it('확률 세 개가 없으면 null이다', () => {
    expect(extractProbabilities('{"banker":0.5}')).toBeNull()
    expect(extractProbabilities('결과 없음')).toBeNull()
    expect(extractProbabilities('{깨진 json}')).toBeNull()
  })
})
