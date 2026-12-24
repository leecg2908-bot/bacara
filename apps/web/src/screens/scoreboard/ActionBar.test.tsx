// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { features } from '../../features.ts'
import { FloatingContext } from '../../floating/FloatingContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(cleanup)

function open(options: Parameters<typeof fakeServices>[0] = {}, isOpen = false) {
  const { screen: shared, ...fake } = fakeServices({ shoes: [shoeOf('BP')], ...options })
  const floating = { isOpen, open: vi.fn(), close: vi.fn(), showApp: vi.fn() }
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <FloatingContext value={floating}>
          <ScoreboardScreen />
        </FloatingContext>
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, session: shared.session, floating, user: userEvent.setup() }
}
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name })

describe('자동 인식 시작', () => {
  beforeEach(() => void Object.assign(features, { capture: true }))

  it('누르면 화면 연결로 간다', async () => {
    const { user } = open()
    await user.click(button('자동 인식 시작')!)
    expect(window.location.pathname).toBe('/capture')
  })

  it('다른 탭에서 기록 중이면 막는다', () => {
    open({ device: { isWriter: false } })
    expect(button('자동 인식 시작')?.disabled).toBe(true)
  })

  it('이미 쓰는 중이거나 끊긴 뒤에는 상태 줄의 버튼을 쓰므로 숨긴다', () => {
    const { session } = open({ capture: { state: 'tracking' } })
    expect(button('자동 인식 시작')).toBeNull()
    for (const state of ['hold', 'lost', 'calibrating', 'syncing'] as const) {
      act(() => session.set({ ...session.getSnapshot(), state }))
      expect(button('자동 인식 시작'), state).toBeNull()
    }
    act(() => session.set({ ...session.getSnapshot(), state: 'idle' }))
    expect(button('자동 인식 시작')).toBeTruthy()
  })

  it('지원하지 않는 기기에서는 버튼 대신 쓸 수 있는 브라우저를 알려 준다', () => {
    open({ device: { canCapture: false } })
    expect(button('자동 인식 시작')).toBeNull()
    expect(screen.getByText('자동 인식은 PC의 Chrome이나 Edge에서 사용할 수 있어요')).toBeTruthy()
  })
})

describe('떠 있는 창', () => {
  it('닫혀 있으면 열고, 열려 있으면 닫는다', async () => {
    const closed = open()
    await closed.user.click(button('떠 있는 창 열기')!)
    expect(closed.floating.open).toHaveBeenCalledTimes(1)
    cleanup()
    const opened = open({}, true)
    expect(button('떠 있는 창 열기')).toBeNull()
    await opened.user.click(button('떠 있는 창 닫기')!)
    expect(opened.floating.close).toHaveBeenCalledTimes(1)
    expect(opened.floating.open).not.toHaveBeenCalled()
  })

  it('열기를 두 번 클릭해도 바로 닫지 않고, 닫기를 두 번 클릭해도 다시 열지 않는다', () => {
    // 같은 버튼의 글자만 바뀌므로 두 번째 클릭은 바뀐 버튼으로 들어온다.
    const opened = open({}, true)
    fireEvent.click(button('떠 있는 창 닫기')!, { detail: 2 })
    expect(opened.floating.close).not.toHaveBeenCalled()
    cleanup()
    const closed = open()
    fireEvent.click(button('떠 있는 창 열기')!, { detail: 2 })
    expect(closed.floating.open).not.toHaveBeenCalled()
  })

  it('Enter를 누르고 있어도 열고 닫기를 되풀이하지 않는다', () => {
    open()
    const target = button('떠 있는 창 열기')!
    expect(fireEvent.keyDown(target, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(target, { key: 'Enter', repeat: true })).toBe(false)
  })

  it('지원하지 않는 기기에서는 숨긴다', () => {
    open({ device: { canFloat: false } })
    expect(screen.queryByText(/떠 있는 창/)).toBeNull()
  })

  it('다른 탭에서 기록 중이어도 보는 용도로 열 수 있다', () => {
    open({ device: { isWriter: false } })
    expect(button('떠 있는 창 열기')?.disabled).toBe(false)
  })
})
