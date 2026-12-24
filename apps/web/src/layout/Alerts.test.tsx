// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { cancelAppUpdate } from '../appUpdate.ts'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { SaveErrorAlert, UpdateNotice, WriterBanner } from './Alerts.tsx'
import { ToastProvider } from './Toast.tsx'

vi.mock('../appUpdate.ts', () => ({ appUpdateReady: { getSnapshot: () => true, subscribe: () => () => {} }, applyAppUpdate: () => {}, cancelAppUpdate: vi.fn() }))
afterEach(cleanup)

function show(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <UpdateNotice />
    </ServicesContext>,
  )
  return fake
}
const notice = () => screen.queryByRole('button', { name: '새 버전 적용' })

it('저장하지 못한 기록이 있으면 새 버전을 권하지 않는다', () => {
  const { device } = show()
  expect(notice()).toBeTruthy()
  act(() => device.set({ ...device.getSnapshot(), saveState: 'failed' }))
  expect(notice()).toBeNull()
})

it('화면을 공유하는 동안에는 새로고침하면 끊기므로 권하지 않는다', () => {
  const { screen: capture } = show()
  const session = capture.session.getSnapshot()
  for (const state of ['calibrating', 'syncing', 'tracking', 'hold'] as const) {
    act(() => capture.session.set({ ...session, state }))
    expect(notice(), state).toBeNull()
  }
  act(() => capture.session.set({ ...session, state: 'lost' }))
  expect(notice()).toBeTruthy()
})

it('누른 뒤에 저장하지 못하거나 화면을 공유하거나 다른 화면으로 가면 적용을 그만둔다', () => {
  const { device, screen: capture } = show()
  const cancelled = () => {
    const { length } = vi.mocked(cancelAppUpdate).mock.calls
    vi.mocked(cancelAppUpdate).mockClear()
    return length > 0
  }
  expect(cancelled(), '알림이 보이는 동안').toBe(false)
  act(() => device.set({ ...device.getSnapshot(), saveState: 'failed' }))
  expect(cancelled(), '저장 실패').toBe(true)
  act(() => device.set({ ...device.getSnapshot(), saveState: 'saved' }))
  cancelled()
  act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'calibrating' }))
  expect(cancelled(), '화면 공유').toBe(true)
  act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'idle' }))
  cancelled()
  cleanup()
  expect(cancelled(), '다른 화면').toBe(true)
})

it('안드로이드에서 저장에 실패하면 창이나 내려받기 대신 앱과 파일 저장으로 안내한다', () => {
  const { services } = fakeServices({ android: {}, device: { saveState: 'failed' } })
  render(
    <ServicesContext value={services}>
      <ToastProvider>
        <SaveErrorAlert />
      </ToastProvider>
    </ServicesContext>,
  )
  const alert = screen.getByRole('alert').textContent
  expect(alert).toContain('앱을 닫기 전에 다시 시도하거나 파일로 저장해 주세요.')
  expect(alert).not.toMatch(/내려받아/)
})

it('다른 탭이 기록을 가져가 읽기 전용이 되면 낭독기에도 알린다', () => {
  const { services } = fakeServices({ device: { isWriter: false } })
  render(
    <ServicesContext value={services}>
      <WriterBanner />
    </ServicesContext>,
  )
  const banner = screen.getByRole('status')
  expect(banner.textContent).toContain('다른 탭에서 기록하고 있어요')
  expect(within(banner).getByRole('button', { name: '여기서 기록하기' })).toBeTruthy()
})

it('저장하지 못한 판을 쥔 채 기록 권한을 넘긴 탭에서는, 들지 않는 다시 시도 대신 여기서 기록하기를 누르면 저장한다고 알린다', () => {
  const { services } = fakeServices({ shoes: [shoeOf('BP')], recorder: { needsClaim: true }, device: { saveState: 'failed', isWriter: false } })
  render(
    <ServicesContext value={services}>
      <ToastProvider>
        <SaveErrorAlert />
      </ToastProvider>
    </ServicesContext>,
  )
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toContain('저장하지 못한 판은 이 탭에만 있어요. 여기서 기록하기를 누르면 저장해요.')
  expect(within(alert).getAllByRole('button').map((button) => button.textContent)).toEqual(['JSON 내보내기'])
})
