import { describe, expect, it, vi } from 'vitest'
import { createAccountService } from './accountService.ts'
import { ApiError } from './apiClient.ts'
import type { AccountApi } from './apiClient.ts'
import type { SyncEngine } from './syncEngine.ts'

function setup(api: Partial<AccountApi> = {}) {
  const calls: string[] = []
  const track = (name: string) => vi.fn(async (...args: unknown[]) => void calls.push([name, ...args.map((arg) => (typeof arg === 'object' ? JSON.stringify(arg) : arg))].join(' ')))
  const engine = { account: { getSnapshot: () => ({ status: 'signed-out' }), subscribe: () => () => {} }, signIn: track('signIn'), signOut: track('signOut'), forget: track('forget'), expire: track('expire'), checkStorage: vi.fn(async () => {}) }
  const account = { id: '계정 1', email: 'me@example.com', locale: 'ko', plan: 'free' } as const
  const service = createAccountService(
    { requestCode: async () => ({ expiresAt: 1 }), verify: async () => account, logout: track('logout'), me: async () => account, deleteAccount: track('delete'), ...api } as AccountApi,
    engine as unknown as SyncEngine,
  )
  return { service, engine, calls }
}
const unauthenticated = () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED'))

describe('계정', () => {
  it('서버가 확인한 계정으로 로그인한다', async () => {
    const { service, calls } = setup()
    await service.verify('ME@example.com', '123456')
    expect(calls).toEqual(['signIn {"id":"계정 1","email":"me@example.com","locale":"ko","plan":"free"}'])
  })

  it('서버에서 이미 로그아웃된 상태면 이 기기도 로그아웃한다', async () => {
    const { service, calls } = setup({ logout: unauthenticated })
    await service.logout(false)
    expect(calls).toEqual(['signOut'])
  })

  it('이 기기의 로그인이 이미 끝났으면 모든 기기에서 로그아웃했다고 하지 않는다', async () => {
    const { service, calls } = setup({ logout: unauthenticated })
    await expect(service.logout(true)).rejects.toThrow('UNAUTHENTICATED')
    expect(calls).toEqual(['expire'])
  })

  it('기기에 저장할 수 없으면 코드를 보내지 않는다', async () => {
    const requestCode = vi.fn(async () => ({ expiresAt: 1 }))
    const { service, engine } = setup({ requestCode })
    engine.checkStorage.mockRejectedValue(new Error('blocked'))
    await expect(service.requestCode('me@example.com')).rejects.toThrow('blocked')
    expect(requestCode).not.toHaveBeenCalled()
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

  it('서버 계정을 지운 뒤 기기에 저장하지 못했으면, 다시 눌렀을 때 만료라고 하지 않고 남은 정리를 마친다', async () => {
    const deleteAccount = vi.fn().mockResolvedValueOnce(undefined).mockImplementation(unauthenticated)
    const { service, engine, calls } = setup({ deleteAccount })
    engine.forget.mockRejectedValueOnce(new Error('quota'))
    await expect(service.remove()).rejects.toThrow('quota')
    await service.remove()
    expect(calls).toEqual(['forget'])
    expect(deleteAccount).toHaveBeenCalledTimes(1)
    // 정리를 마친 뒤의 401은 다시 만료다.
    await expect(service.remove()).rejects.toThrow('UNAUTHENTICATED')
  })

  it('지우다 만 뒤 새로 로그인한 계정은, 로그인이 만료됐으면 지운 것으로 보지 않는다', async () => {
    const deleteAccount = vi.fn().mockResolvedValueOnce(undefined).mockImplementation(unauthenticated)
    const { service, engine } = setup({ deleteAccount })
    engine.forget.mockRejectedValueOnce(new Error('quota'))
    await expect(service.remove()).rejects.toThrow('quota')
    await service.verify('me@example.com', '123456')
    await expect(service.remove()).rejects.toThrow('UNAUTHENTICATED')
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
