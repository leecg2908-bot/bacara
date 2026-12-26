// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(cleanup)

it('구슬판의 구슬을 누르면 그 판의 카드가 보이고, 결과를 고쳐 카드가 지워지면 더는 보이지 않는다', async () => {
  const shoe = shoeOf('BP')
  const rounds = shoe.rounds.map((round, index) => (index === 1 ? { ...round, cards: [4, 1, 5, 2] } : round))
  render(
    <ServicesContext value={fakeServices({ shoes: [{ ...shoe, rounds }] }).services}>
      <ToastProvider>
        <ScoreboardScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  const user = userEvent.setup()
  await user.click(within(screen.getByRole('region', { name: '구슬판' })).getByRole('button', { name: '2판 플레이어 고치기' }))
  const dialog = within(screen.getByRole('dialog', { name: '2판 고치기' }))
  expect(dialog.getByRole('region', { name: '기록된 카드' })).toBeTruthy()

  await user.click(dialog.getByRole('radio', { name: '뱅커' }))
  await user.click(dialog.getByRole('button', { name: '저장' }))
  await user.click(screen.getByRole('button', { name: '2판 뱅커 고치기' }))
  expect(screen.getByRole('dialog', { name: '2판 고치기' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '기록된 카드' })).toBeNull()
})
