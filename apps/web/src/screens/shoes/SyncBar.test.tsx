// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { SyncBar } from './SyncBar.tsx'

afterEach(cleanup)
const account = { status: 'signed-in', email: 'me@example.com' } as const

function show(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(<ServicesContext value={fake.services}><main id="content" tabIndex={-1}><SyncBar /></main></ServicesContext>)
  return { ...fake, user: userEvent.setup() }
}

it('꺼져 있으면 이 기기에만 있다고 알리고 계정으로 안내한다', () => {
  show()
  expect(screen.getByText('이 기기에만 저장하고 있어요')).toBeTruthy()
  expect(screen.getByRole('link', { name: '동기화 켜기' }).getAttribute('href')).toBe('/account')
})

it('실패하면 기록이 이 기기에 있다고 알리고, 다시 시도하는 동안 버튼을 그 자리에 둔다. 또 실패하면 버튼으로, 성공하면 본문으로 초점을 돌려준다', async () => {
  const { user, services, sync } = show({ account, sync: { state: 'failed', pendingCount: 1 } })
  let finish = () => {}
  services.sync.syncNow = () => {
    act(() => sync.set({ state: 'syncing', pendingCount: 1 }))
    return new Promise((resolve) => (finish = resolve))
  }
  const retry = () => screen.getByRole<HTMLButtonElement>('button', { name: '다시 시도' })
  expect(screen.getByText('동기화하지 못했어요. 기록은 이 기기에 있어요.')).toBeTruthy()
  for (const state of ['failed', 'idle'] as const) {
    await user.click(retry())
    expect(retry().disabled).toBe(true)
    expect(screen.getByText('동기화하는 중이에요').getAttribute('aria-live')).toBe('polite')
    // 브라우저는 막힌 버튼에서 초점을 뺀다.
    act(() => (document.activeElement as HTMLElement).blur())
    act(() => sync.set({ state, pendingCount: 0, lastSyncedAt: 1 }))
    await act(async () => finish())
    if (state === 'failed') await waitFor(() => expect(document.activeElement).toBe(retry()))
  }
  expect(screen.queryByRole('button')).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(document.getElementById('content')))
})

it('인터넷이 끊겼으면 실패로 말하지 않고 연결되면 맞춘다고 알린다', () => {
  show({ account, sync: { state: 'failed', pendingCount: 1 }, device: { isOnline: false } })
  expect(screen.getByText('인터넷에 연결되면 동기화해요. 기록은 이 기기에 있어요.')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

it('맞춘 뒤에는 시각을, 맞추는 동안에는 진행 중임을 보여 준다', () => {
  show({ account, sync: { state: 'idle', pendingCount: 0, lastSyncedAt: new Date(2026, 11, 23, 14, 5).getTime() } })
  expect(screen.getByText(/마지막 동기화.*14:05/)).toBeTruthy()
  cleanup()
  show({ account, sync: { state: 'syncing', pendingCount: 3 } })
  expect(screen.getByText('동기화하는 중이에요')).toBeTruthy()
})

it('로그인이 만료되면 다시 로그인하도록 안내한다', () => {
  show({ account: { status: 'expired', email: 'me@example.com' } })
  expect(screen.getByText('로그인이 만료됐어요. 기록은 이 기기에 있어요.')).toBeTruthy()
  expect(screen.getByRole('link', { name: '다시 로그인' }).getAttribute('href')).toBe('/account')
})
