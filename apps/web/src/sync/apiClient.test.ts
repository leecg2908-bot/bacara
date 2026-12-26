import { describe, expect, it, vi } from 'vitest'
import { shoeOf } from '../testing/fakeServices.ts'
import { createApiClient } from './apiClient.ts'

const reply = (body: unknown, init?: ResponseInit) => vi.fn<typeof fetch>(async () => (body === null ? new Response(null, { status: 204 }) : Response.json(body, init)))
const failure = (code: string, status: number, headers: Record<string, string> = {}, extra = {}) => reply({ error: { code, message: 'm', ...extra } }, { status, headers })

describe('요청', () => {
  it('쿠키를 함께 보내고, 충돌 사본 표시는 보내지 않는다', async () => {
    const send = reply({ revision: 3, updatedAt: 10 })
    const shoe = shoeOf('BP', { revision: 2, conflictOf: '00000000-0000-4000-8000-000000000009' })
    expect(await createApiClient(send).putShoe(shoe)).toEqual({ revision: 3, updatedAt: 10 })
    const [path, init] = send.mock.calls[0]!
    expect(path).toBe(`/api/v1/shoes/${shoe.id}`)
    expect(init).toMatchObject({ method: 'PUT', credentials: 'same-origin' })
    const body = JSON.parse(init!.body as string) as Record<string, unknown>
    expect(body).toMatchObject({ id: shoe.id, revision: 2 })
    expect(body).not.toHaveProperty('conflictOf')
  })

  it('카드를 적은 판은 카드까지 보내고, 적지 않은 판에는 카드 칸을 만들지 않는다', async () => {
    const send = reply({ revision: 1, updatedAt: 10 })
    const [first, second] = shoeOf('PB').rounds
    await createApiClient(send).putShoe(shoeOf('', { rounds: [{ ...first!, cards: [0, 4, 8, 1] }, second!] }))
    const body = JSON.parse(send.mock.calls[0]![1]!.body as string) as { rounds: { rounds: object[] } }
    expect(body.rounds.rounds).toEqual([expect.objectContaining({ w: 'P', c: [0, 4, 8, 1] }), expect.not.objectContaining({ c: expect.anything() })])
  })

  it('로그아웃과 삭제는 서버의 약속대로 보낸다', async () => {
    const send = reply(null)
    const api = createApiClient(send)
    await api.logout(false)
    await api.logout(true)
    await api.deleteShoe('x', 4)
    expect(send.mock.calls.map(([path, init]) => [init?.method, path, init?.body])).toEqual([
      ['POST', '/api/v1/auth/logout', '{}'],
      ['POST', '/api/v1/auth/logout', '{"all":true}'],
      ['DELETE', '/api/v1/shoes/x?revision=4', undefined],
    ])
  })
})

describe('오류', () => {
  it('코드와 다시 시도할 시간, 남은 횟수를 전한다', async () => {
    await expect(createApiClient(failure('RATE_LIMITED', 429, { 'retry-after': '30' })).requestCode('a@b.co')).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterMs: 30_000 })
    await expect(createApiClient(failure('INVALID_CODE', 400, {}, { attemptsRemaining: 2 })).verify('a@b.co', '000000')).rejects.toMatchObject({ code: 'INVALID_CODE', attemptsRemaining: 2 })
  })

  it('서버에 닿지 못하면 NETWORK, API가 아닌 응답이면 INVALID_RESPONSE다', async () => {
    await expect(createApiClient(vi.fn<typeof fetch>(() => Promise.reject(new TypeError('failed')))).me()).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
    // 앱 화면을 돌려주는 정적 서버
    const html = vi.fn<typeof fetch>(async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
    await expect(createApiClient(html).listShoes(null)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    await expect(createApiClient(html).me()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    // 서버가 처리했다고 답한 적이 없는데 로그아웃하거나 지운 것으로 보이면 안 된다.
    await expect(createApiClient(html).logout(true)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    await expect(createApiClient(html).deleteAccount()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    await expect(createApiClient(html).deleteShoe('x', 1)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })
})
