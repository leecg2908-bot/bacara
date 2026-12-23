// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { SaveErrorAlert, UpdateNotice } from './Alerts.tsx'
import { ToastProvider } from './Toast.tsx'

vi.mock('../appUpdate.ts', () => ({ appUpdateReady: { getSnapshot: () => true, subscribe: () => () => {} }, applyAppUpdate: () => {} }))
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
