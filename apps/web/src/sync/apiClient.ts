// 서버 API 호출 (TRD 7장). 오류는 코드로만 전하고 문구는 화면이 번역 사전에서 고른다.
import type { Account, Shoe, SyncShoe } from '@scoreboard/core'
import { toSyncShoe } from '@scoreboard/core'

export class ApiError extends Error {
  /** HTTP 상태. 서버에 닿지 못했으면 0 */
  readonly status: number
  readonly code: string
  readonly retryAfterMs: number | undefined
  readonly attemptsRemaining: number | undefined
  /** 409일 때 서버에 있는 내 슈. 서버에 내 슈가 없으면 null, 알 수 없으면 undefined */
  readonly conflictShoe: unknown

  constructor(
    status: number,
    code: string,
    detail: { retryAfterMs?: number | undefined; attemptsRemaining?: number | undefined; conflictShoe?: unknown } = {},
  ) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfterMs = detail.retryAfterMs
    this.attemptsRemaining = detail.attemptsRemaining
    this.conflictShoe = detail.conflictShoe
  }
}

export interface ShoePage {
  /** 아직 검증하지 않은 값 */
  shoes: unknown[]
  nextCursor: string | null
  hasMore: boolean
}

export interface SyncApi {
  listShoes(cursor: string | null): Promise<ShoePage>
  putShoe(shoe: Shoe): Promise<{ revision: number; updatedAt: number }>
  deleteShoe(id: string, revision: number): Promise<void>
}

export interface AccountApi {
  requestCode(email: string): Promise<{ expiresAt: number }>
  verify(email: string, code: string): Promise<Account>
  logout(everywhere: boolean): Promise<void>
  me(): Promise<Account>
  deleteAccount(): Promise<void>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const numberOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

export function createApiClient(fetcher: typeof fetch): SyncApi & AccountApi {
  async function send(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
    let response: Response
    let data: unknown
    try {
      response = await fetcher(`/api/v1${path}`, {
        method,
        credentials: 'same-origin',
        ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        signal: AbortSignal.timeout(20_000),
      })
      const text = await response.text()
      data = text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined
    } catch {
      throw new ApiError(0, 'NETWORK')
    }
    if (response.ok) return { status: response.status, data }
    const error = isRecord(data) && isRecord(data.error) ? data.error : {}
    const seconds = Number(response.headers.get('retry-after'))
    throw new ApiError(response.status, typeof error.code === 'string' ? error.code : 'UNKNOWN', {
      retryAfterMs: seconds > 0 ? seconds * 1000 : undefined,
      attemptsRemaining: numberOf(error.attemptsRemaining),
      ...(response.status === 409 && { conflictShoe: 'shoe' in error ? error.shoe : null }),
    })
  }
  /** 약속과 다른 응답은 서버 오류로 다룬다. 형식을 모르는 값을 저장하지 않는다. */
  const invalid = () => new ApiError(502, 'INVALID_RESPONSE')
  const request = async (method: string, path: string, body?: unknown) => (await send(method, path, body)).data
  /** 내용 없이 성공만 알리는 요청. 앱 화면을 돌려주는 서버의 200을 처리한 것으로 보지 않는다. */
  async function command(method: string, path: string, body?: unknown): Promise<void> {
    if ((await send(method, path, body)).status !== 204) throw invalid()
  }
  function accountOf(data: unknown): Account {
    if (!isRecord(data) || typeof data.email !== 'string' || typeof data.id !== 'string') throw invalid()
    return data as unknown as Account
  }

  return {
    async listShoes(cursor) {
      const data = await request('GET', `/shoes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
      if (!isRecord(data) || !Array.isArray(data.shoes) || typeof data.hasMore !== 'boolean') throw invalid()
      if (data.nextCursor !== null && typeof data.nextCursor !== 'string') throw invalid()
      return { shoes: data.shoes as unknown[], nextCursor: data.nextCursor, hasMore: data.hasMore }
    },
    async putShoe(shoe) {
      const body: SyncShoe = toSyncShoe(shoe)
      const data = await request('PUT', `/shoes/${shoe.id}`, body)
      const [revision, updatedAt] = isRecord(data) ? [numberOf(data.revision), numberOf(data.updatedAt)] : []
      if (revision === undefined || updatedAt === undefined) throw invalid()
      return { revision, updatedAt }
    },
    async deleteShoe(id, revision) {
      await command('DELETE', `/shoes/${id}?revision=${revision}`)
    },
    async requestCode(email) {
      const data = await request('POST', '/auth/code', { email })
      const expiresAt = isRecord(data) ? numberOf(data.expiresAt) : undefined
      if (expiresAt === undefined) throw invalid()
      return { expiresAt }
    },
    async verify(email, code) {
      return accountOf(await request('POST', '/auth/verify', { email, code }))
    },
    async logout(everywhere) {
      await command('POST', '/auth/logout', everywhere ? { all: true } : {})
    },
    async me() {
      return accountOf(await request('GET', '/me'))
    },
    async deleteAccount() {
      await command('DELETE', '/me')
    },
  }
}
