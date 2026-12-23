import { describe, expect, it, vi } from 'vitest'
import { createAccountService } from './accountService.ts'
import { ApiError } from './apiClient.ts'
import type { AccountApi } from './apiClient.ts'
import type { SyncEngine } from './syncEngine.ts'

function setup(api: Partial<AccountApi> = {}) {
  const calls: string[] = []
  const track = (name: string) => vi.fn(async (...args: unknown[]) => void calls.push([name, ...args].join(' ')))
  const engine = { account: { getSnapshot: () => ({ status: 'signed-out' }), subscribe: () => () => {} }, signIn: track('signIn'), signOut: track('signOut'), forget: track('forget'), expire: track('expire') }
  const account = { email: 'me@example.com', locale: 'ko', plan: 'free' } as const
  const service = createAccountService(
    { requestCode: async () => ({ expiresAt: 1 }), verify: async () => account, logout: track('logout'), me: async () => account, deleteAccount: track('delete'), ...api } as AccountApi,
    engine as unknown as SyncEngine,
  )
  return { service, calls }
}
const unauthenticated = () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED'))

describe('계정', () => {
  it('서버가 확인한 이메일로 로그인한다', async () => {
    const { service, calls } = setup()
    await service.verify('ME@example.com', '123456')
    expect(calls).toEqual(['signIn me@example.com'])
  })

  it('서버에서 이미 로그아웃된 상태면 이 기기도 로그아웃한다', async () => {
    const { service, calls } = setup({ logout: unauthenticated })
    await service.logout(false)
    expect(calls).toEqual(['signOut'])
  })

  it('서버가 확인하지 못하면 이 기기도 그대로 둔다', async () => {
    const { service, calls } = setup({ logout: () => Promise.reject(new ApiError(0, 'NETWORK')) })
    await expect(service.logout(true)).rejects.toThrow('NETWORK')
    expect(calls).toEqual([])
  })

  it('계정을 지우면 서버와의 관계를 잊는다. 로그인이 만료됐으면 지운 것으로 보지 않는다', async () => {
    const { service, calls } = setup()
    await service.remove()
    expect(calls).toEqual(['delete', 'forget'])
    const expired = setup({ deleteAccount: unauthenticated })
    await expect(expired.service.remove()).rejects.toThrow('UNAUTHENTICATED')
    expect(expired.calls).toEqual(['expire'])
  })

  it('세션이 끝났으면 만료로 표시하고, 연결 문제면 그대로 둔다', async () => {
    const expired = setup({ me: unauthenticated })
    await expired.service.refresh()
    expect(expired.calls).toEqual(['expire'])
    const offline = setup({ me: () => Promise.reject(new ApiError(0, 'NETWORK')) })
    await offline.service.refresh()
    expect(offline.calls).toEqual([])
  })
})
