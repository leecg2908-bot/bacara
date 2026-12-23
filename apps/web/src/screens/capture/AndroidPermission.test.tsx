// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const PROFILE_ID = SCREEN_PROFILES[0]!.id

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** 설정 화면을 열기만 하고 아직 켜지 않은 채로 둔다. grant를 부르면 켠 것이다. */
function open(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices({ android: { canOverlay: false }, ...options })
  const android = fake.services.android!
  const grant = android.allowOverlay
  android.allowOverlay = vi.fn()
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, android, grant: () => act(grant), user: userEvent.setup() }
}
const title = () => screen.queryByRole('heading', { name: '먼저 권한을 허용해 주세요' })
const button = (name: string) => screen.getByRole('button', { name })

describe('다른 앱 위에 표시 권한', () => {
  it('권한이 없으면 화면을 고르기 전에 두 권한이 왜 필요한지 알린다', () => {
    open()
    expect(title()).toBeTruthy()
    expect(screen.getByRole('heading', { name: '다른 앱 위에 표시' }).parentElement!.textContent).toContain('앱이 뒤에 있는 동안 화면을 읽을 수 없어요')
    const capture = screen.getByRole('heading', { name: '화면 캡처' }).parentElement!.textContent
    expect(capture).toContain('이 기기에서만 읽고 저장하지 않아요')
    expect(capture).toContain('연결할 때마다 안드로이드가 물어봐요')
    expect(screen.queryByRole('button', { name: '화면 선택' })).toBeNull()
  })

  it('버튼을 누를 때만 설정을 열고, 목록에서 이 앱을 찾는 방법을 알린다', async () => {
    const { android, user } = open()
    expect(screen.getByText(/목록이 열리면 이 앱\(바카라 스코어보드\)을 찾아 켜 주세요/)).toBeTruthy()
    expect(android.allowOverlay).not.toHaveBeenCalled()
    await user.click(button('권한 설정 열기'))
    expect(android.allowOverlay).toHaveBeenCalledOnce()
  })

  it('앱의 언어가 휴대폰과 달라도 휴대폰의 목록에 나오는 이름으로 찾게 한다', () => {
    open({ android: { canOverlay: false, name: 'Baccarat Scoreboard' } })
    expect(screen.getByText(/이 앱\(Baccarat Scoreboard\)을 찾아 켜 주세요/)).toBeTruthy()
  })

  it('켜지 않고 돌아오면 직접 입력할 수 있다고 알리고, 다시 시도하거나 기록판으로 갈 수 있다', async () => {
    const { android, user } = open()
    const refused = '아직 꺼져 있어요. 허용하지 않아도 결과를 직접 입력할 수 있어요.'
    expect(screen.queryByText(refused)).toBeNull()
    await user.click(button('권한 설정 열기'))
    expect(screen.getByText(refused)).toBeTruthy()
    await user.click(button('권한 설정 열기'))
    expect(android.allowOverlay).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('link', { name: '직접 입력하기' }))
    expect(window.location.pathname).toBe('/')
  })

  it('작은 휴대폰에서도 직접 입력하기가 보이도록 그 자리까지 올린다', async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this)
    }
    const { user } = open()
    expect(scrolled).toEqual([])
    await user.click(button('권한 설정 열기'))
    expect(scrolled).toEqual([screen.getByRole('link', { name: '직접 입력하기' })])
  })

  it('켜고 돌아오면 화면 선택으로 넘어가고 초점을 잃지 않는다', async () => {
    const { user, grant } = open()
    await user.click(button('권한 설정 열기'))
    grant()
    expect(title()).toBeNull()
    expect(button('화면 선택')).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('이미 허용했으면 바로 화면을 고른다', () => {
    open({ android: { canOverlay: true } })
    expect(title()).toBeNull()
    expect(button('화면 선택')).toBeTruthy()
  })

  it('연결한 뒤에 권한이 꺼져도 연결을 끊거나 다시 묻지 않는다', () => {
    const { services } = open({ capture: { state: 'tracking', profileId: PROFILE_ID } })
    const stop = vi.spyOn(services.capture, 'stop')
    expect(title()).toBeNull()
    expect(stop).not.toHaveBeenCalled()
    expect(services.capture.getSnapshot().state).toBe('tracking')
  })

  it('끊긴 뒤에는 끊긴 이유와 함께 권한을 다시 묻는다', () => {
    open({ capture: { state: 'lost', lostReason: 'locked', profileId: PROFILE_ID } })
    expect(screen.getByRole('alert').textContent).toContain('휴대폰을 잠가서 화면 공유가 끝났어요.')
    expect(title()).toBeTruthy()
  })
})
