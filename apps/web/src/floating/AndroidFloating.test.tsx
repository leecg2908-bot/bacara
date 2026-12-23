// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { AndroidFloating } from './AndroidFloating.tsx'
import { useFloating } from './FloatingContext.ts'

const REGION = { x: 0.1, y: 0.5, width: 0.8, height: 0.2 }

beforeEach(() => window.history.replaceState(null, '', '/settings'))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** 앱 화면이 내려가면 부른다. */
const left = vi.fn()
function AppScreen() {
  const { isOpen, open } = useFloating()
  useEffect(() => left, [])
  return (
    <main id="content" tabIndex={-1}>
      <button type="button" onClick={open}>
        앱 화면 {isOpen ? '창 있음' : '창 없음'}
      </button>
    </main>
  )
}

function show({ android = { isFloating: true }, ...options }: Parameters<typeof fakeServices>[0] = {}) {
  const { services, screen: capture } = fakeServices({ shoes: [shoeOf('BPT')], android, ...options })
  const app = services.android!
  const spies = { moveWindow: vi.spyOn(app, 'moveWindow'), closeWindow: vi.spyOn(app, 'closeWindow'), leave: vi.spyOn(app, 'leave') }
  render(
    <StrictMode>
      <ServicesContext value={services}>
        <AndroidFloating android={app}>
          <AppScreen />
        </AndroidFloating>
      </ServicesContext>
    </StrictMode>,
  )
  // StrictMode는 처음에 화면을 떼었다가 다시 붙인다.
  left.mockClear()
  const patch = (value: Partial<ReturnType<typeof capture.session.getSnapshot>>) => act(() => capture.session.set({ ...capture.session.getSnapshot(), ...value }))
  return { app, patch, services, user: userEvent.setup(), ...spies }
}
const floatWindow = () => screen.queryByRole<HTMLDialogElement>('dialog', { name: '떠 있는 창' })
const inWindow = () => within(floatWindow()!)

describe('창과 앱 화면', () => {
  it('뒤로 가면 창을 덮어 그리고 돌아오면 걷는다. 그동안 앱 화면은 내리지 않는다', () => {
    const { app } = show({ android: {} })
    expect(floatWindow()).toBeNull()
    act(() => app.leave())
    expect(floatWindow()?.open).toBe(true)
    expect(inWindow().getByRole('button', { name: /^수동 입력 중 3판/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: '앱 화면 창 있음' })).toBeTruthy()

    const dialog = floatWindow()!
    act(() => app.openApp())
    // 화면에서 빠지기 전에 닫아야 브라우저가 초점을 돌려준다.
    expect(dialog.open).toBe(false)
    expect(floatWindow()).toBeNull()
    expect(screen.getByRole('button', { name: '앱 화면 창 없음' })).toBeTruthy()
    expect(left).not.toHaveBeenCalled()
  })

  it('Escape나 취소로는 닫히지 않는다', () => {
    show()
    const cancel = createEvent('cancel', floatWindow()!, { cancelable: true })
    fireEvent(floatWindow()!, cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(fireEvent.keyDown(floatWindow()!, { key: 'Escape' })).toBe(false)
  })

  it('권한이 있으면 앱을 뒤로 보내 창을 띄우고, 없으면 권한을 설명하는 화면 연결로 간다', async () => {
    const allowed = show({ android: {} })
    await allowed.user.click(screen.getByRole('button', { name: /^앱 화면/ }))
    expect(allowed.leave).toHaveBeenCalledOnce()
    expect(window.location.pathname).toBe('/settings')
    cleanup()

    const refused = show({ android: { canOverlay: false } })
    await refused.user.click(screen.getByRole('button', { name: /^앱 화면/ }))
    expect(refused.leave).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe('/capture')
  })

  it('상태를 누르면 앱을 열고 본문에 초점을 둔다', async () => {
    const { user } = show()
    await user.click(inWindow().getByRole('button', { name: /^수동 입력 중/ }))
    expect(window.location.pathname).toBe('/')
    expect(floatWindow()).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })
})

describe('창 옮기기', () => {
  it('끌지 않고 눌러서도 로드 판을 피해 옮긴다', async () => {
    const { user, moveWindow } = show({ capture: { state: 'tracking', region: REGION } })
    await user.click(inWindow().getByRole('button', { name: '창 옮기기' }))
    expect(moveWindow).toHaveBeenCalledExactlyOnceWith(REGION)
  })

  it('로드 판을 아직 찾지 못했으면 자리를 주지 않는다. 찾기 시작하는 자리에는 로드 판이 없을 수 있다', async () => {
    const { user, moveWindow } = show({ capture: { state: 'calibrating', region: REGION } })
    await user.click(inWindow().getAllByRole('button', { name: '창 옮기기' })[0]!)
    expect(moveWindow).toHaveBeenCalledExactlyOnceWith(undefined)
  })
})

describe('닫기', () => {
  const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(inWindow().getByRole('button', { name }))

  it.each(['idle', 'lost'] as const)('%s: 화면을 읽지 않으면 바로 닫는다', async (state) => {
    const { user, closeWindow } = show({ capture: { state } })
    await press(user, '닫기')
    expect(closeWindow).toHaveBeenCalledOnce()
  })

  it.each(['calibrating', 'syncing', 'tracking', 'hold'] as const)('%s: 화면 읽기도 끝나므로 한 번 더 묻고 닫는다', async (state) => {
    const { user, closeWindow, services } = show({ capture: { state } })
    await press(user, '닫기')
    expect(closeWindow).not.toHaveBeenCalled()
    expect(inWindow().getByText('자동 인식을 끄고 닫을까요?')).toBeTruthy()
    await press(user, '취소')
    expect(inWindow().queryByText('자동 인식을 끄고 닫을까요?')).toBeNull()

    await press(user, '닫기')
    await press(user, '닫기')
    expect(closeWindow).toHaveBeenCalledOnce()
    // 스스로 껐으므로 끊긴 것으로 남기지 않는다.
    expect(services.capture.getSnapshot().state).toBe('idle')
  })

  it('묻는 사이에 화면 읽기가 끝났으면 다시 처음 머리줄로 돌아간다', async () => {
    const { user, patch } = show({ capture: { state: 'tracking' } })
    await press(user, '닫기')
    patch({ state: 'lost', lostReason: 'locked' })
    expect(inWindow().queryByText('자동 인식을 끄고 닫을까요?')).toBeNull()
  })
})

describe('로드 판을 가릴 때', () => {
  const warning = () => inWindow().queryByText('창이 로드를 가려서 기록을 멈췄어요. 옮겨 주세요')
  const asks = () => inWindow().queryAllByRole('img', { name: /^다음이/ })

  it('자동 기록 중에 겹치면 問路 자리에 안내가 나오고, 비켜나면 스스로 사라진다', () => {
    const { patch } = show({ capture: { state: 'tracking', region: REGION } })
    expect(warning()).toBeNull()
    patch({ isCovered: true })
    expect(warning()).toBeTruthy()
    expect(asks()).toHaveLength(0)
    expect(inWindow().getByRole('button', { name: /^잠시 멈췄어요 3판/ })).toBeTruthy()
    expect(inWindow().getByRole('status').textContent).toBe('잠시 멈췄어요')
    // 가린 동안에도 직접 입력할 수 있다.
    expect(inWindow().getByRole<HTMLButtonElement>('button', { name: '뱅커' }).disabled).toBe(false)

    patch({ isCovered: false })
    expect(warning()).toBeNull()
    expect(asks()).toHaveLength(2)
    expect(inWindow().getByRole('button', { name: /^자동 기록 중 3판/ })).toBeTruthy()
  })

  it('안내에 있는 버튼으로도 옮긴다', async () => {
    const { user, moveWindow } = show({ capture: { state: 'tracking', isCovered: true, region: REGION } })
    await user.click(within(inWindow().getByRole('alert')).getByRole('button', { name: '창 옮기기' }))
    expect(moveWindow).toHaveBeenCalledExactlyOnceWith(REGION)
  })

  it('확인 요청이 있으면 그것이 먼저다', () => {
    show({ capture: { state: 'hold', holdReason: 'mismatch', isCovered: true } })
    expect(warning()).toBeNull()
    expect(inWindow().getByRole('button', { name: '확인이 필요해요 3판 기록판 열기' })).toBeTruthy()
  })
})
