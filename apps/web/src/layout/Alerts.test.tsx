// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { UpdateNotice } from './Alerts.tsx'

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
