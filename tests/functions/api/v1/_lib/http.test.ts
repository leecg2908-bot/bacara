import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, route, type ErrorCode } from '../../../../../functions/api/v1/_lib/http.ts'
import { call, type TestEnv } from './helpers.ts'

afterEach(() => vi.restoreAllMocks())

/** 처리기가 이 오류를 던졌을 때의 응답 상태와 서버 로그 */
async function fail(error: unknown) {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { status } = await call(route({ POST: () => Promise.reject(error) }), {} as TestEnv, { method: 'POST' })
  return { status, log: log.mock.calls }
}

describe('서버 로그', () => {
  it.each<[ErrorCode, number]>([['EMAIL_UNAVAILABLE', 503], ['NOT_CONFIGURED', 503], ['DECISION_UNAVAILABLE', 502], ['RATE_LIMITED', 429]])(
    '서버 쪽 실패와 요청 제한(%s)은 코드만 한 줄 남긴다',
    async (code, status) => {
      expect(await fail(new ApiError(code, { detail: 'user@example.com' }))).toEqual({ status, log: [['api error', 'POST', code]] })
    },
  )

  it('예상하지 못한 오류는 문구 없이 종류만 남긴다', async () => {
    expect(await fail(new TypeError('user@example.com'))).toEqual({ status: 500, log: [['api error', 'POST', 'TypeError']] })
    vi.restoreAllMocks()
    expect(await fail('user@example.com')).toEqual({ status: 500, log: [['api error', 'POST', 'string']] })
  })

  it.each<ErrorCode>(['INVALID_REQUEST', 'INVALID_CODE', 'UNAUTHENTICATED', 'REVISION_CONFLICT'])('쓰는 사람 쪽의 오류(%s)는 남기지 않는다', async (code) => {
    expect((await fail(new ApiError(code))).log).toEqual([])
  })
})
