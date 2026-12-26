// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import type { AccountState } from '../../state/types.ts'
import { createValue } from '../../state/value.ts'
import { createAccountService } from '../../sync/accountService.ts'
import { ApiError } from '../../sync/apiClient.ts'
import type { AccountApi } from '../../sync/apiClient.ts'
import type { SyncEngine } from '../../sync/syncEngine.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { AccountScreen } from './AccountScreen.tsx'

beforeEach(() => {
  window.history.replaceState(null, '', '/account')
  localStorage.clear()
})
afterEach(cleanup)

const EMAIL = 'me@example.com'
const signedIn = { status: 'signed-in', email: EMAIL } as const

function show(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <AccountScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const emailInput = () => screen.getByRole('textbox', { name: '이메일' }) as HTMLInputElement
const codeInput = () => screen.findByRole('textbox', { name: '6자리 코드' }) as Promise<HTMLInputElement>

async function toCode(options: Parameters<typeof fakeServices>[0] = {}) {
  const shown = show(options)
  await shown.user.type(emailInput(), EMAIL)
  await shown.user.click(button('코드 받기'))
  await codeInput()
  return shown
}

describe('이메일', () => {
  it('로그인하면 기록이 서버에 저장된다고 먼저 알리고 코드를 요청한다', async () => {
    const { user, services } = show()
    const request = vi.spyOn(services.account, 'requestCode')
    expect(screen.getByText(/이 기기의 슈 기록이 서버에 저장돼요/)).toBeTruthy()
    await user.type(emailInput(), `  ${EMAIL} {Enter}`)
    expect(request).toHaveBeenCalledWith(EMAIL)
    // 가입했는지 알 수 있는 말을 하지 않는다.
    expect((await screen.findByText(new RegExp(EMAIL))).textContent).not.toMatch(/가입|회원/)
    expect(document.activeElement).toBe(await codeInput())
  })

  it('이메일 모양이 아니면 보내지 않고 이유를 보여 준다', async () => {
    const { user, services } = show()
    const request = vi.spyOn(services.account, 'requestCode')
    await user.type(emailInput(), 'me@')
    await user.click(button('코드 받기'))
    expect(request).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('이메일 주소를 확인해 주세요')
    expect(emailInput().getAttribute('aria-invalid')).toBe('true')
  })

  it.each([
    [new ApiError(0, 'NETWORK'), '인터넷에 연결되지 않았어요'],
    [new ApiError(503, 'EMAIL_UNAVAILABLE'), '지금은 메일을 보낼 수 없어요'],
    [new ApiError(429, 'RATE_LIMITED', { retryAfterMs: 90_000 }), '2분 뒤에 다시 시도'],
    [new ApiError(500, 'INTERNAL'), '서버에 문제가 있어요'],
    [new Error('IndexedDB is not available'), '이 기기에 저장할 수 없어요'],
  ])('%s: 이메일을 남겨 두고 이유를 알린다', async (error, message) => {
    const { user, services } = show()
    services.account.requestCode = () => Promise.reject(error)
    await user.type(emailInput(), EMAIL)
    await user.click(button('코드 받기'))
    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(emailInput().value).toBe(EMAIL)
    expect(button('코드 받기').disabled).toBe(false)
  })
})

describe('코드', () => {
  it('숫자 6자리만 받고, 맞으면 로그인된 화면으로 바뀐다', async () => {
    const { user, services } = await toCode()
    const verify = vi.spyOn(services.account, 'verify')
    const input = await codeInput()
    expect(input.getAttribute('autocomplete')).toBe('one-time-code')
    expect(button('로그인').disabled).toBe(true)
    await user.type(input, '12a3 456789')
    expect(input.value).toBe('123456')
    await user.click(button('로그인'))
    expect(verify).toHaveBeenCalledWith(EMAIL, '123456')
    expect(await screen.findByRole('heading', { name: '내 계정' })).toBeTruthy()
    expect(screen.getByText(EMAIL)).toBeTruthy()
  })

  it('틀릴 때마다 남은 횟수를 알리고 5번째에는 새 코드를 요구한다', async () => {
    const { user, services } = await toCode()
    let left = 5
    services.account.verify = () => Promise.reject(new ApiError(400, 'INVALID_CODE', { attemptsRemaining: --left }))
    for (const remaining of [4, 3, 2, 1]) {
      await user.clear(await codeInput())
      await user.type(await codeInput(), '000000')
      await user.click(button('로그인'))
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(`${remaining}번 더`))
    }
    await user.clear(await codeInput())
    await user.type(await codeInput(), '000000')
    await user.click(button('로그인'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('새 코드를 받아 주세요'))
    await user.clear(await codeInput())
    await user.type(await codeInput(), '123456')
    expect(button('로그인').disabled).toBe(true)

    await user.click(button('새 코드 받기'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect((await codeInput()).value).toBe('')
  })

  it('만료된 코드도 새 코드를 요구한다', async () => {
    const { user, services } = await toCode()
    services.account.verify = () => Promise.reject(new ApiError(400, 'CODE_UNAVAILABLE', { attemptsRemaining: 0 }))
    await user.type(await codeInput(), '123456{Enter}')
    expect((await screen.findByRole('alert')).textContent).toContain('새 코드를 받아 주세요')
  })

  it('이메일을 바꾸면 적었던 주소로 돌아간다', async () => {
    const { user } = await toCode()
    await user.click(button('이메일 바꾸기'))
    expect(emailInput().value).toBe(EMAIL)
    expect(document.activeElement).toBe(emailInput())
  })

  it('메일을 보고 오는 동안 화면이 다시 열려도 받은 코드를 넣을 수 있다', async () => {
    await toCode()
    cleanup()
    const { user, services } = show()
    const verify = vi.spyOn(services.account, 'verify')
    expect(screen.getByText(new RegExp(EMAIL))).toBeTruthy()
    await user.type(await codeInput(), '123456{Enter}')
    expect(verify).toHaveBeenCalledWith(EMAIL, '123456')
    // 쓴 코드를 다시 묻지 않는다.
    await screen.findByRole('heading', { name: '내 계정' })
    cleanup()
    show()
    expect(emailInput().value).toBe('')
  })

  it('이메일을 바꾸거나 코드를 쓸 수 있는 시간이 지나면 다시 열 때 처음부터 묻는다', async () => {
    const { user } = await toCode()
    await user.click(button('이메일 바꾸기'))
    cleanup()
    show()
    expect(emailInput()).toBeTruthy()
    cleanup()

    await toCode()
    cleanup()
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_001)
    show()
    expect(emailInput()).toBeTruthy()
    expect(localStorage).toHaveLength(0)
    later.mockRestore()
  })

  it('브라우저가 저장을 막아도 코드를 받아 로그인할 수 있다', async () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((name) => vi.spyOn(Storage.prototype, name).mockImplementation(blocked))
    const { user } = await toCode()
    await user.type(await codeInput(), '123456{Enter}')
    expect(await screen.findByRole('heading', { name: '내 계정' })).toBeTruthy()
    for (const spy of spies) spy.mockRestore()
  })
})

describe('키보드와 화면 낭독기', () => {
  const main = () => document.getElementById('content')

  it('로그인하거나 로그아웃해 화면이 바뀌면 초점을 본문에 둔다', async () => {
    const { user } = await toCode()
    await user.type(await codeInput(), '123456{Enter}')
    await screen.findByRole('heading', { name: '내 계정' })
    await waitFor(() => expect(document.activeElement).toBe(main()))
    await user.click(button('로그아웃'))
    await screen.findByRole('textbox', { name: '이메일' })
    await waitFor(() => expect(document.activeElement).toBe(main()))
  })

  /** 서버의 답을 기다리는 동안 버튼이 막혀 초점을 잃었다가 실패한다. */
  async function failWhileFocused(user: ReturnType<typeof show>['user'], name: string) {
    await user.click(button(name))
    // 브라우저는 막힌 버튼에서 초점을 뺀다.
    act(() => (document.activeElement as HTMLElement).blur())
  }

  it('코드 보내기, 로그아웃, 확인 대화상자에서 실패하면 누른 버튼으로 초점을 돌려준다', async () => {
    let fail = () => {}
    const failing = () => new Promise<never>((_, reject) => (fail = () => reject(new ApiError(0, 'NETWORK_ERROR'))))
    const signedOut = show()
    signedOut.services.account.requestCode = failing
    await signedOut.user.type(emailInput(), EMAIL)
    await failWhileFocused(signedOut.user, '코드 받기')
    await act(async () => fail())
    await waitFor(() => expect(document.activeElement).toBe(button('코드 받기')))
    cleanup()

    const { user, services } = show({ account: signedIn })
    services.account.logout = failing
    await failWhileFocused(user, '로그아웃')
    await act(async () => fail())
    await waitFor(() => expect(document.activeElement).toBe(button('로그아웃')))

    services.account.remove = failing
    await user.click(button('계정 삭제'))
    const confirm = within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '계정 삭제', hidden: true })
    await user.click(confirm)
    act(() => (document.activeElement as HTMLElement).blur())
    await act(async () => fail())
    await waitFor(() => expect(document.activeElement).toBe(confirm))
  })

  it('지금 동기화를 누르면 끝난 뒤 버튼으로 초점을 돌려주고 결과를 알린다. 스스로 맞출 때는 알리지 않는다', async () => {
    const { user, services, sync } = show({ account: signedIn, sync: { state: 'idle', pendingCount: 0, lastSyncedAt: 1 } })
    let finish = () => {}
    services.sync.syncNow = () => {
      act(() => sync.set({ state: 'syncing', pendingCount: 0, lastSyncedAt: 1 }))
      return new Promise((resolve) => (finish = resolve))
    }
    const text = () => screen.getByText(/동기화하는 중|마지막 동기화|동기화하지 못했어요/)
    const live = () => text().getAttribute('aria-live')
    const auto = (state: 'syncing' | 'idle' | 'failed') => act(() => sync.set({ state, pendingCount: 0, lastSyncedAt: 1 }))
    for (const state of ['syncing', 'idle'] as const) {
      auto(state)
      expect(live()).toBe('off')
    }
    await user.click(button('지금 동기화'))
    expect(live()).toBe('polite')
    // 브라우저는 막힌 버튼에서 초점을 뺀다.
    act(() => (document.activeElement as HTMLElement).blur())
    auto('idle')
    await act(async () => finish())
    expect(live()).toBe('polite')
    await waitFor(() => expect(document.activeElement).toBe(button('지금 동기화')))
    for (const [state, expected] of [['syncing', 'off'], ['idle', 'off'], ['syncing', 'off'], ['failed', 'polite'], ['syncing', 'off'], ['idle', 'off']] as const) {
      auto(state)
      expect(live(), state).toBe(expected)
    }
  })
})

describe('로그인한 뒤', () => {
  it('계정은 로그인한 경우에만 서버에 묻는다', async () => {
    const out = fakeServices({})
    const refreshOut = vi.spyOn(out.services.account, 'refresh')
    render(<ServicesContext value={out.services}><ToastProvider><AccountScreen /></ToastProvider></ServicesContext>)
    expect(refreshOut).not.toHaveBeenCalled()
    cleanup()
    const fake = fakeServices({ account: signedIn })
    const refresh = vi.spyOn(fake.services.account, 'refresh')
    render(<ServicesContext value={fake.services}><ToastProvider><AccountScreen /></ToastProvider></ServicesContext>)
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  })

  it('동기화 상태와 마지막 시각을 보여 주고 바로 맞출 수 있다', async () => {
    const { user, services, sync } = show({ account: signedIn, sync: { state: 'idle', pendingCount: 2, lastSyncedAt: new Date(2026, 11, 23, 14, 5).getTime() } })
    const syncNow = vi.spyOn(services.sync, 'syncNow')
    expect(screen.getByText(/14:05/)).toBeTruthy()
    expect(screen.getByText(/올리지 않은 변경 2개/)).toBeTruthy()
    await user.click(button('지금 동기화'))
    expect(syncNow).toHaveBeenCalled()
    sync.set({ state: 'failed', pendingCount: 2 })
    expect(await screen.findByText('동기화하지 못했어요. 기록은 이 기기에 있어요.')).toBeTruthy()
    sync.set({ state: 'syncing', pendingCount: 2 })
    await waitFor(() => expect(button('지금 동기화').disabled).toBe(true))
    expect(screen.getByRole('link', { name: '슈 기록 보기' }).getAttribute('href')).toBe('/shoes')
  })

  it('로그아웃은 이 기기만, 모든 기기는 확인한 뒤에 한다', async () => {
    const { user, services } = show({ account: signedIn, shoes: [shoeOf('BP')] })
    const logout = vi.spyOn(services.account, 'logout')
    await user.click(button('모든 기기에서 로그아웃'))
    expect(logout).not.toHaveBeenCalled()
    const dialog = within(screen.getByRole('dialog', { hidden: true }))
    await user.click(dialog.getByRole('button', { name: '취소', hidden: true }))
    expect(logout).not.toHaveBeenCalled()
    await user.click(button('로그아웃'))
    expect(logout).toHaveBeenCalledWith(false)
    expect(await screen.findByRole('textbox', { name: '이메일' })).toBeTruthy()
    expect(await services.shoes.list()).toHaveLength(1)
  })

  it('확인하면 모든 기기에서 로그아웃하고, 기기의 기록은 남긴다', async () => {
    const { user, services } = show({ account: signedIn, shoes: [shoeOf('BP')] })
    const logout = vi.spyOn(services.account, 'logout')
    await user.click(button('모든 기기에서 로그아웃'))
    await user.click(within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '로그아웃', hidden: true }))
    expect(logout.mock.calls).toEqual([[true]])
    expect(await screen.findByRole('textbox', { name: '이메일' })).toBeTruthy()
    expect(await services.shoes.list()).toHaveLength(1)
  })

  it('로그아웃하지 못하면 로그인된 채로 이유를 알린다', async () => {
    const { user, services } = show({ account: signedIn })
    services.account.logout = () => Promise.reject(new ApiError(0, 'NETWORK'))
    await user.click(button('로그아웃'))
    expect((await screen.findByRole('alert')).textContent).toContain('인터넷에 연결되지 않았어요')
    expect(screen.getByText(EMAIL)).toBeTruthy()
  })
})

describe('계정 삭제', () => {
  const open = async (options: Parameters<typeof fakeServices>[0] = {}) => {
    const shown = show({ account: signedIn, shoes: [shoeOf('BP')], ...options })
    await shown.user.click(button('계정 삭제'))
    return { ...shown, dialog: within(screen.getByRole('dialog', { hidden: true })) }
  }

  it('서버 기록이 지워진다고 알리고, 기기 기록은 기본으로 남긴다', async () => {
    const { user, services, dialog } = await open()
    const remove = vi.spyOn(services.account, 'remove')
    const clear = vi.spyOn(services, 'clearDevice')
    expect(dialog.getByText(/서버에 저장된 슈 기록이 모두 지워져요/)).toBeTruthy()
    expect(dialog.getByRole('checkbox', { name: '이 기기의 슈 기록과 저장된 화면 영역도 함께 삭제', hidden: true })).toBeTruthy()
    expect((dialog.getByRole('checkbox', { hidden: true }) as HTMLInputElement).checked).toBe(false)
    await user.click(dialog.getByRole('button', { name: '계정 삭제', hidden: true }))
    expect(remove).toHaveBeenCalled()
    expect(await screen.findByRole('textbox', { name: '이메일' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
  })

  it('함께 지우기를 고르면 서버를 지운 뒤에 기기 기록도 지운다', async () => {
    const { user, services, dialog } = await open()
    const order: string[] = []
    const remove = services.account.remove
    services.account.remove = async () => {
      await remove()
      order.push('server')
    }
    const clear = services.clearDevice
    services.clearDevice = async () => {
      await clear()
      order.push('device')
    }
    await user.click(dialog.getByRole('checkbox', { hidden: true }))
    await user.click(dialog.getByRole('button', { name: '계정 삭제', hidden: true }))
    await screen.findByRole('textbox', { name: '이메일' })
    expect(order).toEqual(['server', 'device'])
  })

  it('함께 지우기를 고른 뒤 다른 탭이 기록을 가져가면 그 탭의 기록을 지우지 않는다', async () => {
    const { user, services, device, dialog } = await open()
    const clear = vi.spyOn(services, 'clearDevice')
    const box = () => dialog.getByRole<HTMLInputElement>('checkbox', { hidden: true })
    await user.click(box())
    act(() => device.set({ ...device.getSnapshot(), isWriter: false }))
    expect([box().checked, box().disabled]).toEqual([false, true])
    expect(dialog.getByText(/이 탭에서는 삭제할 수 없어요/)).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: '계정 삭제', hidden: true }))
    expect(await screen.findByText(/^계정을 삭제했어요/)).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
    expect(await services.shoes.list()).toHaveLength(1)
  })

  it('실패하면 아무것도 지우지 않고 다시 할 수 있다', async () => {
    const { user, services, dialog } = await open()
    services.account.remove = () => Promise.reject(new ApiError(500, 'INTERNAL'))
    const clear = vi.spyOn(services, 'clearDevice')
    await user.click(dialog.getByRole('checkbox', { hidden: true }))
    await user.click(dialog.getByRole('button', { name: '계정 삭제', hidden: true }))
    expect((await dialog.findByRole('alert', { hidden: true })).textContent).toContain('서버에 문제가 있어요')
    expect(clear).not.toHaveBeenCalled()
    expect((dialog.getByRole('button', { name: '계정 삭제', hidden: true }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('서버 계정은 지웠지만 기기를 정리하지 못했을 때', () => {
  /** 저장 공간이 모자란 기기. 화면을 다시 열어도 서버의 계정은 지워진 채로 있다. */
  function device() {
    const account = createValue<AccountState>(signedIn)
    const state = { isFull: true, isDeleted: false }
    const engine = {
      account,
      expire: async () => account.set({ status: 'expired', email: EMAIL }),
      forget: async () => {
        if (state.isFull) throw new DOMException('full', 'QuotaExceededError')
        account.set({ status: 'signed-out' })
      },
      signOut: async () => account.set({ status: 'signed-out' }),
      checkStorage: async () => {
        throw new Error('IndexedDB is not available')
      },
    }
    const whenAlive = async () => {
      if (state.isDeleted) throw new ApiError(401, 'UNAUTHENTICATED')
    }
    const deleteAccount = vi.fn(async () => {
      await whenAlive()
      state.isDeleted = true
    })
    const api = { me: whenAlive, deleteAccount, logout: whenAlive }
    const openScreen = () => {
      cleanup()
      const fake = fakeServices({ shoes: [shoeOf('BP')] })
      fake.services.account = createAccountService(api as unknown as AccountApi, engine as unknown as SyncEngine)
      render(<ServicesContext value={fake.services}><ToastProvider><AccountScreen /></ToastProvider></ServicesContext>)
      return { ...fake, user: userEvent.setup() }
    }
    return { state, account, deleteAccount, openScreen }
  }
  const confirmIn = () => within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '계정 삭제', hidden: true })
  async function failToDelete(user: ReturnType<typeof userEvent.setup>) {
    await user.click(button('계정 삭제'))
    await user.click(confirmIn())
    return (await screen.findByRole('alert', { hidden: true })).textContent
  }

  it('계정은 이미 지웠고 이 기기의 정리만 남았다고 알리고, 다시 누르면 끝낸다', async () => {
    const { state, openScreen } = device()
    const { user } = openScreen()
    const message = await failToDelete(user)
    expect(message).toContain('계정과 서버 기록은 이미 삭제했어요')
    expect(message).toContain('이 기기의 정리만 남았어요')
    state.isFull = false
    await user.click(confirmIn())
    expect(await screen.findByText(/^계정을 삭제했어요/)).toBeTruthy()
    expect(emailInput()).toBeTruthy()
  })

  it('창을 닫아도 계정이 남아 있는 것처럼 보이지 않는다', async () => {
    const { openScreen } = device()
    const { user } = openScreen()
    await failToDelete(user)
    await user.click(within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '취소', hidden: true }))
    expect(screen.getByText(/이 기기의 정리만 남았어요/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '내 계정' })).toBeNull()
  })

  it('새로고침한 뒤 서버가 로그인이 끝났다고 해도 다시 로그인하라고 하지 않고, 남은 정리를 끝낸다', async () => {
    const { state, account, deleteAccount, openScreen } = device()
    await failToDelete(openScreen().user)
    const { user } = openScreen()
    await waitFor(() => expect(account.getSnapshot().status).toBe('expired'))
    expect(screen.queryByText(/다시 로그인해 주세요/)).toBeNull()
    expect(screen.queryByRole('textbox', { name: '이메일' })).toBeNull()
    expect(screen.getByText(/이 기기의 정리만 남았어요/)).toBeTruthy()

    await user.click(button('남은 정리 마치기'))
    expect((await screen.findByRole('alert')).textContent).toContain('이 기기에 저장할 수 없어요')
    state.isFull = false
    await user.click(button('남은 정리 마치기'))
    expect(await screen.findByText(/^계정을 삭제했어요/)).toBeTruthy()
    expect(emailInput().value).toBe('')
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('content')))
    // 정리만 남았을 때는 서버에 삭제를 다시 부탁하지 않는다.
    expect(deleteAccount).toHaveBeenCalledTimes(1)
    openScreen()
    expect(screen.queryByText(/이 기기의 정리만 남았어요/)).toBeNull()
  })

  it('정리하지 않고 로그아웃한 뒤 새로 로그인할 때의 저장 오류를 지운 계정의 일로 알리지 않는다', async () => {
    const { openScreen } = device()
    const { user } = openScreen()
    await failToDelete(user)
    await user.click(within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '취소', hidden: true }))
    await user.click(button('로그아웃'))
    await user.type(await screen.findByRole('textbox', { name: '이메일' }), EMAIL)
    await user.click(button('코드 받기'))
    const message = (await screen.findByRole('alert')).textContent
    expect(message).toContain('이 기기에 저장할 수 없어요')
    expect(message).not.toContain('이미 삭제했어요')
  })

  it('다른 탭에서 같은 이메일로 새로 로그인하면 새 계정을 지운 계정으로 보지 않는다', async () => {
    const { openScreen } = device()
    const { user } = openScreen()
    await failToDelete(user)
    await user.click(within(screen.getByRole('dialog', { hidden: true })).getByRole('button', { name: '취소', hidden: true }))
    expect(screen.queryByRole('heading', { name: '내 계정' })).toBeNull()
    // 이메일이 같아 계정 상태는 바뀌지 않는다. 다른 탭이 저장소를 바꾼 것만 알 수 있다.
    act(() => {
      localStorage.clear()
      window.dispatchEvent(new StorageEvent('storage'))
    })
    expect(screen.getByRole('heading', { name: '내 계정' })).toBeTruthy()
    expect(screen.queryByText(/이 기기의 정리만 남았어요/)).toBeNull()
  })
})

it('로그인이 만료되면 주소를 채운 로그인 화면을 보여 주고, 기록은 계속할 수 있다', () => {
  const { services } = show({ account: { status: 'expired', email: EMAIL } })
  expect(screen.getByText('로그인이 만료됐어요. 다시 로그인해 주세요. 기록은 계속할 수 있어요.')).toBeTruthy()
  expect(emailInput().value).toBe(EMAIL)
  expect(services.recorder.record({ winner: 'banker', playerPair: false, bankerPair: false })).toBeNull()
})
