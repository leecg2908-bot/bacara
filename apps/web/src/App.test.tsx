// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import { ServicesContext } from './app/ServicesContext.ts'
import { fakeServices } from './testing/fakeServices.ts'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('처음 여는 화면은 불러온 뒤에 본문으로 초점을 옮기고, 앱을 처음 켤 때는 옮기지 않는다', async () => {
  const user = userEvent.setup()
  render(
    <ServicesContext value={fakeServices({ settings: { onboardingAcceptedAt: 1 } }).services}>
      <App />
    </ServicesContext>,
  )
  expect(document.activeElement).toBe(document.body)

  // 기록판 말고는 처음 열 때 불러오므로, 누른 순간에는 옮길 본문이 아직 없다.
  for (const name of ['설정', '슈 기록', '기록판', '설정']) {
    await user.click(screen.getAllByRole('link', { name })[0]!)
    expect(await screen.findByRole('heading', { level: 1, name })).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id, name).toBe('content'))
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0)
  }
})
