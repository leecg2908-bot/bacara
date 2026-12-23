// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playHoldSound } from '../capture/holdSound.ts'
import { ToastProvider, useToast } from '../layout/Toast.tsx'
import { fakeServices } from '../testing/fakeServices.ts'
import { CaptureAlerts } from './CaptureAlerts.tsx'
import { ServicesContext } from './ServicesContext.ts'

vi.mock('../capture/holdSound.ts', () => ({ playHoldSound: vi.fn() }))

beforeEach(() => vi.mocked(playHoldSound).mockClear())
afterEach(cleanup)

function Delete({ onExpire }: { onExpire: () => void }) {
  const toast = useToast()
  return <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo: () => {}, onExpire })}>삭제</button>
}

/** 앱과 같이 StrictMode로 그린다. 구독이 겹치면 알림과 소리가 두 번 난다. */
function open(options: Parameters<typeof fakeServices>[0] = {}, onExpire = () => {}) {
  const { screen: shared, services, settings } = fakeServices(options)
  render(
    <StrictMode>
      <ServicesContext value={services}>
        <ToastProvider>
          <CaptureAlerts />
          <Delete onExpire={onExpire} />
        </ToastProvider>
      </ServicesContext>
    </StrictMode>,
  )
  const change = (value: Partial<ReturnType<typeof shared.session.getSnapshot>>) => act(() => shared.session.set({ ...shared.session.getSnapshot(), ...value }))
  return { shared, services, settings, change, user: userEvent.setup() }
}

it('자동으로 새 슈를 시작하면 알리고, 되돌리기를 누르면 이전 슈로 돌아간다', async () => {
  const { shared, user } = open()
  const undo = vi.fn(async () => {})
  act(() => shared.announceNewShoe(undo))
  expect(screen.getByText('새 슈를 시작했어요')).toBeTruthy()
  expect(undo).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '되돌리기' }))
  expect(undo).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('새 슈를 시작했어요')).toBeNull()
})

it('확인하기 전에 새 슈로 넘어가면 앞 슈에 빠진 판이 있을 수 있다고 알린다', async () => {
  const { shared, user } = open()
  const undo = vi.fn(async () => {})
  act(() => shared.announceNewShoe(undo, true))
  expect(screen.getByText('새 슈를 시작했어요. 앞 슈에 빠진 판이 있을 수 있어요')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '되돌리기' }))
  expect(undo).toHaveBeenCalledTimes(1)
})

it('슈를 삭제한 직후에 새 슈가 시작돼도 삭제를 되돌릴 수 있다', async () => {
  const onExpire = vi.fn()
  const { shared, user } = open({}, onExpire)
  await user.click(screen.getByRole('button', { name: '삭제' }))
  act(() => shared.announceNewShoe())
  expect(screen.getByText('슈를 삭제했어요')).toBeTruthy()
  expect(onExpire).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '되돌리기' }))
  expect(screen.getByText('새 슈를 시작했어요')).toBeTruthy()
  expect(onExpire).not.toHaveBeenCalled()
})

it('언어를 바꾼 뒤에는 바꾼 언어로 알린다', () => {
  const { shared, settings } = open()
  act(() => settings.set({ ...settings.getSnapshot(), locale: 'en' }))
  act(() => shared.announceNewShoe())
  expect(screen.getByText('New shoe started')).toBeTruthy()
})

it('확인이 필요한 상태로 바뀔 때만 소리를 한 번 낸다', () => {
  const { change } = open({ settings: { holdSound: true }, capture: { state: 'tracking' } })
  expect(playHoldSound).not.toHaveBeenCalled()
  change({ state: 'hold', holdReason: 'mismatch' })
  expect(playHoldSound).toHaveBeenCalledTimes(1)
  // 확인을 기다리는 동안 읽은 값만 바뀌면 다시 내지 않는다.
  change({ holdReason: 'gap-too-large' })
  expect(playHoldSound).toHaveBeenCalledTimes(1)
  change({ state: 'tracking', holdReason: undefined })
  change({ state: 'lost', lostReason: 'user' })
  expect(playHoldSound).toHaveBeenCalledTimes(1)
  change({ state: 'tracking', lostReason: undefined })
  change({ state: 'hold', holdReason: 'mismatch' })
  expect(playHoldSound).toHaveBeenCalledTimes(2)
})

it('설정에서 끄면 소리를 내지 않고, 켜면 다음 확인부터 낸다', () => {
  const { change, settings } = open({ capture: { state: 'tracking' } })
  change({ state: 'hold', holdReason: 'mismatch' })
  expect(playHoldSound).not.toHaveBeenCalled()
  act(() => settings.set({ ...settings.getSnapshot(), holdSound: true }))
  expect(playHoldSound).not.toHaveBeenCalled()
  change({ state: 'tracking', holdReason: undefined })
  change({ state: 'hold', holdReason: 'mismatch' })
  expect(playHoldSound).toHaveBeenCalledTimes(1)
})
