// functions/ 안에 두면 Pages가 *.test.ts도 라우트로 만들기 때문에 여기에 둔다.
import { describe, expect, it } from 'vitest'
import { onRequest } from '../../functions/api/v1/health.ts'

const call = (method: string) =>
  onRequest({ request: new Request('http://localhost/api/v1/health', { method }) })

describe('/api/v1/health', () => {
  it('GET에 200과 상태만 담은 JSON을 캐시 없이 돌려준다', async () => {
    const response = call('GET')

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it.each(['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s는 405로 거절한다', (method) => {
    const response = call(method)

    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
