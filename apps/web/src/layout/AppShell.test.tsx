// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

  it('기록판이 아닌 화면에서도 멈춘 것을 알리고 확인 요청을 연다', async () => {
    window.history.replaceState(null, '', '/shoes')
    show(<AppShell title="슈 기록">본문</AppShell>, { capture: { state: 'hold', holdReason: 'mismatch' } })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('확인이 필요해요')
    await userEvent.click(within(alert).getByRole('link', { name: '확인하기' }))
    expect(window.location.pathname + window.location.search).toBe('/?review=1')
  })

  it('기록판이 아닌 화면에서도 연결이 끊긴 것을 알리고 다시 연결할 수 있다', async () => {
    window.history.replaceState(null, '', '/settings')
    const { screen: capture } = show(<AppShell title="설정">본문</AppShell>, { capture: { state: 'tracking' } })
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'lost', lostReason: 'user' }))
    expect(screen.getByRole('alert').textContent).toContain('화면 연결이 끊겼어요')
    await userEvent.click(within(screen.getByRole('alert')).getByRole('link', { name: '다시 연결' }))
    expect(window.location.pathname).toBe('/capture')
  })

  it('확인하기에 초점이 있을 때 저절로 풀리면 초점을 본문에 둔다', async () => {
    window.history.replaceState(null, '', '/settings')
    const { screen: capture } = show(<AppShell title="설정">본문</AppShell>, { capture: { state: 'hold', holdReason: 'mismatch' } })
    act(() => within(screen.getByRole('alert')).getByRole('link', { name: '확인하기' }).focus())
    act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'tracking', holdReason: undefined }))
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('상태 줄이 있는 기록판과 화면 연결에서는 겹쳐 알리지 않는다', () => {
    show(<AppShell title="기록판" variant="board">본문</AppShell>, { capture: { state: 'hold' } })
    expect(screen.queryByRole('alert')).toBeNull()
    cleanup()
    window.history.replaceState(null, '', '/capture')
    show(<AppShell title="화면 연결">본문</AppShell>, { capture: { state: 'lost' } })
    expect(screen.queryByRole('alert')).toBeNull()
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

describe('저절로 뜨는 알림', () => {
  function Triggers({ onUndo, onExpire, onNext }: { onUndo: () => void; onExpire: () => void; onNext: () => void }) {
    const toast = useToast()
    return (
      <>
        <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo, onExpire })}>삭제</button>
        <button onClick={() => toast.show({ message: '새 슈를 시작했어요', onUndo: onNext, auto: true })}>새 슈</button>
        <button onClick={() => toast.show({ message: '이어 가요', auto: true })}>이어 감</button>
        <button onClick={() => toast.show({ message: '자동 인식을 껐어요' })}>끄기</button>
      </>
    )
  }
  const press = (name: string) => act(() => screen.getByRole('button', { name }).click())
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
  const open = () => {
    vi.useFakeTimers()
    const [onUndo, onExpire, onNext] = [vi.fn(), vi.fn(), vi.fn()]
    const view = show(<Triggers onUndo={onUndo} onExpire={onExpire} onNext={onNext} />)
    return { onUndo, onExpire, onNext, view }
  }
  const shown = () => screen.getByRole('status').textContent

  it('삭제를 되돌릴 시간이 남아 있으면 끝난 뒤에 차례대로 보여 준다', () => {
    const { onExpire, onNext } = open()
    press('삭제')
    press('새 슈')
    press('이어 감')
    expect(shown()).toBe('슈를 삭제했어요되돌리기')
    expect(onExpire).not.toHaveBeenCalled()
    wait(8100)
    expect(onExpire).toHaveBeenCalledOnce()
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
    press('되돌리기')
    expect(onNext).toHaveBeenCalledOnce()
    expect(shown()).toBe('이어 가요')
    wait(8100)
    expect(shown()).toBe('')
  })

  it('삭제를 되돌린 뒤에도 기다리던 알림이 이어서 뜬다', () => {
    const { onUndo, onExpire } = open()
    press('삭제')
    press('새 슈')
    press('되돌리기')
    expect(onUndo).toHaveBeenCalledOnce()
    expect(onExpire).not.toHaveBeenCalled()
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
  })

  it('직접 한 일의 알림은 바로 바꾸고, 기다리던 알림은 그 뒤에 보여 준다', () => {
    const { onExpire } = open()
    press('삭제')
    press('새 슈')
    press('끄기')
    expect(onExpire).toHaveBeenCalledOnce()
    expect(shown()).toBe('자동 인식을 껐어요')
    wait(8100)
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
  })

  it('되돌릴 삭제가 없으면 바로 보여 준다', () => {
    open()
    press('끄기')
    press('새 슈')
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
  })

  it('알림이 기다리는 채로 앱을 닫아도 아무 일도 확정하지 않는다', () => {
    const { onExpire, onNext } = open()
    press('삭제')
    press('새 슈')
    cleanup()
    wait(20_000)
    expect(onExpire).not.toHaveBeenCalled()
    expect(onNext).not.toHaveBeenCalled()
  })
})
