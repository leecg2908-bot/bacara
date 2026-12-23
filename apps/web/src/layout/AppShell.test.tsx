// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { AppShell } from './AppShell.tsx'
import { ToastProvider, useToast } from './Toast.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function show(children: ReactNode, options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(<ServicesContext value={fake.services}><ToastProvider>{children}</ToastProvider></ServicesContext>)
  return fake
}

describe('AppShell', () => {
  it('주 메뉴와 하단 고지를 표시하고 나중 단계의 링크는 숨긴다', () => {
    show(<AppShell title="기록판"><p>본문</p></AppShell>)
    const [menu] = screen.getAllByRole('navigation', { name: '주 메뉴' })
    expect(within(menu!).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/', '/shoes', '/settings'])
    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('기록 도구입니다. 다음 결과를 예측하지 않습니다.')
    expect(within(footer).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/about', '/terms', '/privacy'])
    expect(document.querySelector('a[href="/capture"], a[href="/account"]')).toBeNull()
  })

  it('화면 제목을 제목 요소와 문서 제목에 넣고 언어를 표시한다', () => {
    show(<AppShell title="설정">본문</AppShell>, { settings: { locale: 'en' } })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('설정')
    expect(document.title).toBe('설정 · Baccarat Scoreboard')
    expect(document.documentElement.lang).toBe('en')
  })

  it('기록판의 메뉴 버튼은 메뉴를 열고 Escape로 닫으면 초점을 돌려준다', async () => {
    show(<AppShell title="기록판" variant="board">본문</AppShell>)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: '메뉴 열기' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await user.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    await user.keyboard('{Escape}')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
  })

  it('저장에 실패하면 알리고 다시 시도와 내보내기를 준다', async () => {
    const { device } = show(<AppShell title="기록판" records>본문</AppShell>, { shoes: [shoeOf('BP')] })
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => device.set({ ...device.getSnapshot(), saveState: 'failed' }))
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('기록을 저장하지 못했어요')
    expect(within(alert).getByRole('button', { name: 'JSON 내보내기' })).toBeTruthy()
    await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('다른 탭이 기록 중이면 읽기 전용을 알리고 권한을 가져올 수 있다', async () => {
    show(<AppShell title="기록판" records>본문</AppShell>, { device: { isWriter: false } })
    expect(screen.getByText('다른 탭에서 기록하고 있어요')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '여기서 기록하기' }))
    expect(screen.queryByText('다른 탭에서 기록하고 있어요')).toBeNull()
  })

  it('기록과 관계없는 화면에는 저장과 권한 알림이 없다', () => {
    show(<AppShell title="설정">본문</AppShell>, { device: { isWriter: false, saveState: 'failed' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('다른 탭에서 기록하고 있어요')).toBeNull()
  })
})

describe('되돌리기 알림', () => {
  function Trigger({ onUndo, onExpire }: { onUndo: () => void; onExpire: () => void }) {
    const toast = useToast()
    return <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo, onExpire })}>삭제</button>
  }

  it('되돌리면 만료 처리를 하지 않는다', async () => {
    const [onUndo, onExpire] = [vi.fn(), vi.fn()]
    show(<Trigger onUndo={onUndo} onExpire={onExpire} />)
    await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    expect(screen.getByRole('status').textContent).toContain('슈를 삭제했어요')
    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(onUndo).toHaveBeenCalledOnce()
    expect(onExpire).not.toHaveBeenCalled()
    expect(screen.queryByText('슈를 삭제했어요')).toBeNull()
  })

  it('8초가 지나면 사라지고 만료 처리를 한 번만 한다', () => {
    vi.useFakeTimers()
    const [onUndo, onExpire] = [vi.fn(), vi.fn()]
    show(<Trigger onUndo={onUndo} onExpire={onExpire} />)
    act(() => screen.getByRole('button', { name: '삭제' }).click())
    act(() => vi.advanceTimersByTime(7900))
    expect(onExpire).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(200))
    expect(onExpire).toHaveBeenCalledOnce()
    expect(screen.queryByText('슈를 삭제했어요')).toBeNull()
  })

  it('초점이 있는 동안에는 사라지지 않는다', () => {
    vi.useFakeTimers()
    const onExpire = vi.fn()
    show(<Trigger onUndo={vi.fn()} onExpire={onExpire} />)
    act(() => screen.getByRole('button', { name: '삭제' }).click())
    act(() => screen.getByRole('button', { name: '되돌리기' }).focus())
    act(() => vi.advanceTimersByTime(20_000))
    expect(onExpire).not.toHaveBeenCalled()
    act(() => screen.getByRole('button', { name: '되돌리기' }).blur())
    act(() => vi.advanceTimersByTime(8100))
    expect(onExpire).toHaveBeenCalledOnce()
  })

  it('새 알림이 뜨면 앞 알림은 바로 만료 처리한다', async () => {
    const onExpire = vi.fn()
    show(<Trigger onUndo={vi.fn()} onExpire={onExpire} />)
    await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    expect(onExpire).toHaveBeenCalledOnce()
    expect(screen.getAllByText('슈를 삭제했어요')).toHaveLength(1)
  })
})
