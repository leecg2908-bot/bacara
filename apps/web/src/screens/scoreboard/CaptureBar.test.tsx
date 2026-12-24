// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(async () => {
  cleanup()
  // 미뤄 둔 초점 옮기기가 다음 시험의 화면에서 일어나지 않게 한다.
  await new Promise((resolve) => requestAnimationFrame(resolve))
})

function open(capture: Partial<FakeSession> = {}, options: Parameters<typeof fakeServices>[0] = {}) {
  const { screen: shared, ...fake } = fakeServices({ shoes: [shoeOf('BPP')], capture, ...options })
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ScoreboardScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  const change = (value: Partial<FakeSession>) => act(() => shared.session.set({ ...shared.session.getSnapshot(), ...value }))
  return { ...fake, session: shared.session, change, user: userEvent.setup() }
}
const bar = () => within(screen.getByRole('region', { name: '자동 인식' }))
const address = () => window.location.pathname + window.location.search

it('자동 인식을 쓰지 않으면 아무것도 보이지 않는다', () => {
  open()
  expect(screen.queryByRole('region', { name: '자동 인식' })).toBeNull()
  expect(screen.queryByText('수동 입력 중')).toBeNull()
})

it('자동 기록 중에는 상태를 보여 주고, 끄면 수동 입력으로 돌아가며 알린다', async () => {
  const { session, user } = open({ state: 'tracking' })
  expect(bar().getByRole('status').textContent).toBe('자동 기록 중')
  await user.click(bar().getByRole('button', { name: '자동 인식 끄기' }))
  expect(session.getSnapshot().state).toBe('idle')
  expect(screen.queryByRole('region', { name: '자동 인식' })).toBeNull()
  expect(screen.getByText('자동 인식을 껐어요. 결과를 직접 입력해 주세요')).toBeTruthy()
  // 누른 버튼이 사라졌으므로 초점을 본문으로 옮긴다.
  await waitFor(() => expect(document.activeElement?.id).toBe('content'))
})

it.each([
  ['mismatch', '화면과 내 기록이 달라서 자동 기록을 멈췄어요.'],
  ['ambiguous', '화면에 맞는 순서가 여러 개라서 자동 기록을 멈췄어요.'],
  ['gap-too-large', '화면과 내 기록이 여러 판 달라서 자동 기록을 멈췄어요.'],
  ['low-confidence', '화면을 읽지 못해서 자동 기록을 멈췄어요.'],
] as const)('확인이 필요하면 이유(%s)를 알리고, 확인하기는 확인 요청을 연다', async (holdReason, reason) => {
  const { user } = open({ state: 'hold', holdReason })
  expect(bar().getByRole('status').textContent).toBe(`확인이 필요해요${reason}`)
  await user.click(bar().getByRole('button', { name: '확인하기' }))
  expect(address()).toBe('/?review=1')
})

it('확인 요청에 답하지 않고 자동 인식을 끌 수 있다', async () => {
  const { session, services, user } = open({ state: 'hold', holdReason: 'low-confidence' })
  const before = services.recorder.getSnapshot().shoe?.rounds
  await user.click(bar().getByRole('button', { name: '자동 인식 끄기' }))
  expect(session.getSnapshot().state).toBe('idle')
  expect(services.recorder.getSnapshot().shoe?.rounds).toBe(before)
  expect(screen.queryByRole('region', { name: '자동 인식' })).toBeNull()
  expect(screen.getByText('자동 인식을 껐어요. 결과를 직접 입력해 주세요')).toBeTruthy()
})

it.each([
  ['user', '화면 공유가 끝났어요.'],
  ['system', '브라우저나 기기가 화면 공유를 끝냈어요.'],
  ['locked', '휴대폰을 잠가서 화면 공유가 끝났어요.'],
  ['error', '화면을 더 읽을 수 없어요.'],
  ['profile-off', '이 화면의 자동 인식을 잠시 중단했어요.'],
  ['not-writer', '다른 탭에서 기록을 시작했어요.'],
] as const)('연결이 끊기면 이유(%s)를 알리고 다시 연결할 수 있다', async (lostReason, reason) => {
  const { user } = open({ state: 'lost', lostReason })
  expect(bar().getByRole('status').textContent).toBe(`화면 연결이 끊겼어요${reason}`)
  await user.click(bar().getByRole('link', { name: '다시 연결' }))
  expect(address()).toBe('/capture')
})

it('연결이 끊긴 뒤 수동으로 계속하면 상태 줄이 사라진다', async () => {
  const { session, user } = open({ state: 'lost', lostReason: 'user' })
  await user.click(bar().getByRole('button', { name: '수동으로 계속' }))
  expect(session.getSnapshot().state).toBe('idle')
  expect(screen.queryByRole('region', { name: '자동 인식' })).toBeNull()
  await waitFor(() => expect(document.activeElement?.id).toBe('content'))
})

it.each(['calibrating', 'syncing'] as const)('맞추다가(%s) 나오면 연결이 곧 끝나므로 상태 줄이 깜빡이지 않게 보이지 않는다', (state) => {
  open({ state })
  expect(screen.queryByRole('region', { name: '자동 인식' })).toBeNull()
})

it('상태가 바뀌면 화면 낭독기가 읽도록 같은 자리의 문구만 바꾼다', () => {
  const { change } = open({ state: 'tracking' })
  const status = bar().getByRole('status')
  change({ state: 'hold', holdReason: 'mismatch' })
  expect(bar().getByRole('status')).toBe(status)
  expect(status.textContent).toContain('확인이 필요해요')
  change({ state: 'lost', holdReason: undefined, lostReason: 'user' })
  expect(bar().getByRole('status')).toBe(status)
  expect(status.querySelector('button, a')).toBeNull()
})

describe('안드로이드에서 앱을 보는 동안', () => {
  const PAUSED = '앱을 보는 동안에는 기록을 멈춰요. 라이브 앱으로 돌아가면 이어서 기록해요.'

  it('자동 기록이 멈췄다고 알리고 라이브 앱으로 돌아갈 수 있다', async () => {
    const { services, user } = open({ state: 'tracking', isCovered: true }, { android: {} })
    expect(bar().getByRole('status').textContent).toBe(`잠시 멈췄어요${PAUSED}`)
    await user.click(bar().getByRole('button', { name: '라이브 앱으로' }))
    expect(services.android!.isFloating.getSnapshot()).toBe(true)
    expect(bar().getByRole('button', { name: '자동 인식 끄기' })).toBeTruthy()
  })

  it('확인 요청이면 멈춘 이유와 확인하기가 먼저다', () => {
    open({ state: 'hold', holdReason: 'mismatch', isCovered: true }, { android: {} })
    expect(bar().getByRole('status').textContent).toBe('확인이 필요해요화면과 내 기록이 달라서 자동 기록을 멈췄어요.')
    expect(bar().getAllByRole('button').map((button) => button.textContent)).toEqual(['확인하기', '자동 인식 끄기'])
  })

  it('안드로이드가 공유를 끝냈으면 브라우저 이야기를 하지 않는다', () => {
    open({ state: 'lost', lostReason: 'system' }, { android: {} })
    expect(bar().getByRole('status').textContent).toBe('화면 연결이 끊겼어요안드로이드가 화면 공유를 끝냈어요.')
  })

  it('라이브 앱과 나란히 보고 있으면 계속 기록하므로 돌아가라고 하지 않는다', () => {
    open({ state: 'tracking' }, { android: {} })
    expect(bar().getByRole('status').textContent).toBe('자동 기록 중')
    expect(bar().getAllByRole('button').map((button) => button.textContent)).toEqual(['자동 인식 끄기'])
  })
})

it('확인하기에 있던 초점이 자동 인식 끄기로 옮겨 가지 않는다', () => {
  const { change } = open({ state: 'hold', holdReason: 'mismatch' })
  act(() => bar().getByRole('button', { name: '확인하기' }).focus())
  change({ state: 'tracking', holdReason: undefined })
  expect(document.activeElement).not.toBe(bar().getByRole('button', { name: '자동 인식 끄기' }))
})

it.each(['확인하기', '자동 인식 끄기'])('%s에 있던 초점은 그 버튼이 사라지면 본문으로 간다', async (name) => {
  const { change } = open({ state: 'hold', holdReason: 'mismatch' })
  act(() => bar().getByRole('button', { name }).focus())
  change(name === '확인하기' ? { state: 'tracking', holdReason: undefined } : { state: 'lost', holdReason: undefined, lostReason: 'user' })
  await waitFor(() => expect(document.activeElement?.id).toBe('content'))
})

it('초점이 없던 사람의 초점은 상태가 바뀌어도 옮기지 않는다', async () => {
  const { change } = open({ state: 'tracking' })
  change({ state: 'hold', holdReason: 'mismatch' })
  change({ state: 'tracking', holdReason: undefined })
  await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(document.activeElement).toBe(document.body)
})

it('영어와 중국어로도 보여 준다', () => {
  const { settings } = open({ state: 'hold', holdReason: 'mismatch' }, { settings: { locale: 'en' } })
  expect(within(screen.getByRole('region', { name: 'Screen reading' })).getByRole('button', { name: 'Check' })).toBeTruthy()
  act(() => settings.set({ ...settings.getSnapshot(), locale: 'zh-Hans' }))
  expect(within(screen.getByRole('region', { name: '自动识别' })).getByRole('status').textContent).toBe('需要您确认画面与您的记录不同，已暂停自动记录。')
})
