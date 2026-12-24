// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { Dialog } from '../dialogs/Dialog.tsx'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { AppShell } from './AppShell.tsx'
import { ToastProvider, useToast } from './Toast.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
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

  it('메뉴 밖을 누르거나 지금 화면의 링크를 눌러도 메뉴가 닫힌다', async () => {
    show(<AppShell title="기록판" variant="board"><p>본문</p></AppShell>)
    const user = userEvent.setup()
    const button = () => screen.getByRole('button', { name: /^메뉴/ })
    const length = window.history.length
    await user.click(button())
    // 사파리는 버튼을 눌러도 초점을 주지 않아 초점이 빠지는 것으로는 알 수 없다.
    fireEvent.pointerDown(screen.getByText('본문'))
    expect(button().getAttribute('aria-expanded')).toBe('false')
    await user.click(button())
    const menu = document.getElementById(button().getAttribute('aria-controls')!)!
    await user.click(within(menu).getByRole('link', { name: '기록판' }))
    expect(button().getAttribute('aria-expanded')).toBe('false')
    expect(window.history.length).toBe(length)
  })

  it('메뉴에서 지금 화면의 링크를 키보드로 눌러도 초점을 잃지 않는다', async () => {
    show(<AppShell title="기록판" variant="board">본문</AppShell>)
    const user = userEvent.setup()
    act(() => screen.getByRole('button', { name: '메뉴 열기' }).focus())
    await user.keyboard('{Enter}{Tab}')
    expect(document.activeElement?.textContent).toBe('기록판')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '메뉴 열기' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('본문으로 건너뛰어도 주소와 방문 기록이 바뀌지 않는다', async () => {
    window.history.replaceState({ fromApp: true }, '', '/about')
    show(<AppShell title="안내">본문</AppShell>)
    await userEvent.click(screen.getByRole('link', { name: '본문으로 건너뛰기' }))
    expect(document.activeElement?.id).toBe('content')
    expect(window.location.hash).toBe('')
    expect(window.history.state).toEqual({ fromApp: true })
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

  it('초점과 포인터 가운데 하나만 떠나면 계속 멈춘다', () => {
    vi.useFakeTimers()
    const onExpire = vi.fn()
    show(<Trigger onUndo={vi.fn()} onExpire={onExpire} />)
    for (let count = 0; count < 2; count += 1) act(() => screen.getByRole('button', { name: '삭제' }).click())
    const [first, second] = screen.getAllByRole('button', { name: '되돌리기' })
    // 초점이 있는데 마우스가 지나갔다.
    act(() => first!.focus())
    fireEvent.pointerOver(first!.parentElement!)
    fireEvent.pointerLeave(first!.parentElement!)
    act(() => vi.advanceTimersByTime(20_000))
    // 다른 알림을 가리키는 동안 초점이 떠났다.
    fireEvent.pointerOver(second!.parentElement!)
    act(() => first!.blur())
    act(() => vi.advanceTimersByTime(20_000))
    expect(onExpire).not.toHaveBeenCalled()
    fireEvent.pointerLeave(second!.parentElement!)
    act(() => vi.advanceTimersByTime(8100))
    expect(onExpire).toHaveBeenCalledTimes(2)
  })

  it('새 알림이 떠도 앞 알림은 제 시간이 끝날 때까지 되돌릴 수 있다', () => {
    vi.useFakeTimers()
    const [onUndo, onExpire] = [vi.fn(), vi.fn()]
    show(<Trigger onUndo={onUndo} onExpire={onExpire} />)
    const remove = () => act(() => screen.getByRole('button', { name: '삭제' }).click())
    remove()
    act(() => vi.advanceTimersByTime(5000))
    remove()
    expect(onExpire).not.toHaveBeenCalled()
    expect(screen.getAllByText('슈를 삭제했어요')).toHaveLength(2)
    act(() => vi.advanceTimersByTime(3100))
    expect(onExpire).toHaveBeenCalledOnce()
    expect(screen.getAllByText('슈를 삭제했어요')).toHaveLength(1)
    act(() => screen.getByRole('button', { name: '되돌리기' }).click())
    expect(onUndo).toHaveBeenCalledOnce()
    act(() => vi.advanceTimersByTime(20_000))
    expect(onExpire).toHaveBeenCalledOnce()
  })

  it('셋까지만 쌓고, 넘치면 가장 오래된 것부터 확정한다', async () => {
    const onExpire = vi.fn()
    show(<Trigger onUndo={vi.fn()} onExpire={onExpire} />)
    for (let count = 0; count < 3; count += 1) await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    expect(onExpire).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    expect(onExpire).toHaveBeenCalledOnce()
    expect(screen.getAllByRole('button', { name: '되돌리기' })).toHaveLength(3)
  })

  it('키보드로 한 일이면 되돌리기에 초점을 두고, Tab이나 Esc로 떠나면 초점을 돌려준다', async () => {
    const onExpire = vi.fn()
    function Keyboard() {
      const toast = useToast()
      const back = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button ref={back}>다음 줄</button>
          <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo: () => {}, onExpire, onLeave: () => back.current?.focus() })}>삭제</button>
        </>
      )
    }
    show(<Keyboard />)
    const user = userEvent.setup()
    for (const key of ['{Tab}', '{Escape}']) {
      act(() => screen.getByRole('button', { name: '삭제' }).focus())
      await user.keyboard('{Enter}')
      const undo = screen.getAllByRole('button', { name: '되돌리기' }).at(-1)!
      expect(document.activeElement).toBe(undo)
      // 누르고 있던 Enter가 되풀이되어 바로 되돌리지 않는다.
      expect(fireEvent.keyDown(undo, { key: 'Enter', repeat: true })).toBe(false)
      await user.keyboard(key)
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '다음 줄' }))
    }
    expect(onExpire).not.toHaveBeenCalled()
  })

  it('초점이 있던 되돌리기가 눌리거나 새 알림에 밀려 사라지면 초점을 본문에 둔다', async () => {
    function Replace() {
      const toast = useToast()
      return <button onClick={() => toast.show({ message: '화면대로 고쳤어요', onUndo: () => {}, kind: 'replace' })}>고치기</button>
    }
    show(<AppShell title="기록판"><Replace /></AppShell>)
    const undo = () => screen.getByRole('button', { name: '되돌리기' })
    const fix = () => act(() => screen.getByRole('button', { name: '고치기' }).click())
    fix()
    act(() => undo().focus())
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByText('화면대로 고쳤어요')).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))

    fix()
    act(() => undo().focus())
    fix()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })
})

describe('저절로 뜨는 알림', () => {
  function Triggers({ onUndo, onExpire, onNext }: { onUndo: () => void; onExpire: () => void; onNext: () => void }) {
    const toast = useToast()
    return (
      <>
        <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo, onExpire })}>삭제</button>
        <button onClick={() => toast.show({ message: '새 슈를 시작했어요', onUndo: onNext, auto: true, kind: 'new-shoe' })}>새 슈</button>
        <button onClick={() => toast.show({ message: '이어 가요', auto: true })}>이어 감</button>
        <button onClick={() => toast.show({ message: '자동 인식을 껐어요' })}>끄기</button>
        <button onClick={() => toast.show({ message: '화면의 판으로 바꿨어요', onUndo: onNext, kind: 'replace' })}>판 바꿈</button>
        <button onClick={() => toast.show({ message: '기기의 기록을 모두 지웠어요', kind: 'cleared' })}>모두 지움</button>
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

  it('삭제를 되돌릴 시간을 줄이지 않고 함께 보인다', () => {
    const { onExpire, onNext } = open()
    press('삭제')
    press('새 슈')
    expect(shown()).toBe('슈를 삭제했어요되돌리기새 슈를 시작했어요되돌리기')
    expect(onExpire).not.toHaveBeenCalled()
    wait(8100)
    expect(onExpire).toHaveBeenCalledOnce()
    expect(onNext).not.toHaveBeenCalled()
    expect(shown()).toBe('')
  })

  it('되돌리기가 없는 알림은 새 알림이 바꾸고, 되돌리기가 있는 알림은 남긴다', () => {
    const { onExpire } = open()
    press('삭제')
    press('이어 감')
    press('끄기')
    expect(shown()).toBe('슈를 삭제했어요되돌리기자동 인식을 껐어요')
    press('새 슈')
    expect(shown()).toBe('슈를 삭제했어요되돌리기새 슈를 시작했어요되돌리기')
    expect(onExpire).not.toHaveBeenCalled()
  })

  it('새 슈를 이어서 시작하면 되돌릴 수 없게 된 앞 알림을 바꾼다', () => {
    open()
    press('새 슈')
    press('새 슈')
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
  })

  it('가리키던 알림이 새 알림으로 바뀌면 새 알림은 제 시간에 사라지고, 포인터가 알림 위에 남아 있으면 계속 멈춘다', () => {
    open()
    const box = (message: string) => screen.getByText(message).parentElement!
    press('이어 감')
    fireEvent.pointerEnter(box('이어 가요'))
    wait(20_000)
    expect(shown()).toBe('이어 가요')
    // 사라진 알림에는 포인터가 떠났다는 이벤트가 오지 않는다.
    press('끄기')
    wait(8100)
    expect(shown()).toBe('')

    // 새 알림이 멈춰 있는 포인터 아래에 뜨면 크롬은 알림을 감싼 상자에서 옮겨 온 것으로 알린다.
    press('이어 감')
    fireEvent.pointerEnter(box('이어 가요'))
    press('끄기')
    fireEvent.pointerOver(box('자동 인식을 껐어요'), { relatedTarget: screen.getByRole('status') })
    wait(20_000)
    expect(shown()).toBe('자동 인식을 껐어요')
    fireEvent.pointerLeave(box('자동 인식을 껐어요'))
    wait(8100)
    expect(shown()).toBe('')

    press('삭제')
    press('이어 감')
    fireEvent.pointerEnter(box('슈를 삭제했어요'))
    press('끄기')
    wait(20_000)
    expect(shown()).toBe('슈를 삭제했어요되돌리기자동 인식을 껐어요')
  })

  it('뒤에 한 일 때문에 되돌려도 소용없게 된 알림은 바로 거둔다', () => {
    const { onExpire } = open()
    press('판 바꿈')
    press('삭제')
    press('새 슈')
    expect(shown()).toBe('슈를 삭제했어요되돌리기새 슈를 시작했어요되돌리기')
    press('모두 지움')
    expect(shown()).toBe('기기의 기록을 모두 지웠어요')
    expect(onExpire).toHaveBeenCalledOnce()
  })

  it('화면이 가려졌거나 대화상자가 열려 있는 동안에는 시간을 세지 않는다', () => {
    const { view } = open()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    press('새 슈')
    wait(60_000)
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
    hidden.mockReturnValue(false)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    wait(7900)
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
    wait(200)
    expect(shown()).toBe('')

    // 대화상자가 열려 있으면 알림은 뒤에 깔려 누를 수 없다.
    press('새 슈')
    const dialog = render(<ServicesContext value={view.services}><Dialog title="판 고치기" onClose={() => {}}>내용</Dialog></ServicesContext>)
    wait(60_000)
    expect(shown()).toBe('새 슈를 시작했어요되돌리기')
    dialog.unmount()
    wait(8100)
    expect(shown()).toBe('')
  })

  it('직접 한 일의 알림은 화면이 가려져도 8초가 지나면 확정한다', () => {
    const { onExpire } = open()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    press('삭제')
    wait(8100)
    expect(onExpire).toHaveBeenCalledOnce()
  })

  it('알림이 떠 있는 채로 앱을 닫아도 아무 일도 확정하지 않는다', () => {
    const { onExpire, onNext } = open()
    press('삭제')
    press('새 슈')
    cleanup()
    wait(20_000)
    expect(onExpire).not.toHaveBeenCalled()
    expect(onNext).not.toHaveBeenCalled()
  })
})
