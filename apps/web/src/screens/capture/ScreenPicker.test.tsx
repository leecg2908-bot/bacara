// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const PROFILE_ID = SCREEN_PROFILES[0]!.id
type Result = 'started' | 'cancelled' | 'blocked' | 'failed'

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('화면 선택', () => {
  it('화면은 이 기기에서만 읽는다고 먼저 알린다', () => {
    open()
    expect(screen.getByRole('heading', { name: '라이브 화면을 골라 주세요' })).toBeTruthy()
    expect(screen.getByText('화면은 이 기기에서만 읽고 저장하지 않아요')).toBeTruthy()
    expect(button('화면 선택').disabled).toBe(false)
  })

  it('어느 브라우저에서 확인했는지 시작하기 전에 알린다', () => {
    open()
    expect(screen.getByText('PC의 Chrome이나 Edge를 권해요. 다른 브라우저에서는 아직 확인하지 못했어요.').className).toBe('muted')
  })

  it('누른 처리 안에서 바로 선택 창을 열고, 고르는 동안 다시 누르지 못하게 한다', async () => {
    const { services } = open()
    let choose: (result: Result) => void = () => {}
    const select = vi.fn(() => new Promise<Result>((resolve) => (choose = resolve)))
    services.capture.selectScreen = select
    // 화면 낭독기는 글이 들어오기 전부터 있던 자리의 변화만 확실히 읽는다.
    const status = button('화면 선택').parentElement!.querySelector('[role="status"]')!
    // 브라우저는 클릭 처리가 끝난 뒤에 부르면 선택 창을 열어 주지 않는다. 그래서 기다리지 않고 확인한다.
    fireEvent.click(button('화면 선택'))
    expect(select).toHaveBeenCalledExactlyOnceWith(PROFILE_ID)
    expect(button('화면 선택').disabled).toBe(true)
    expect(status.textContent).toBe('브라우저가 띄운 창에서 화면을 골라 주세요')

    choose('failed')
    await screen.findByRole('alert')
    expect(button('화면 선택').disabled).toBe(false)
    expect(screen.queryByText('브라우저가 띄운 창에서 화면을 골라 주세요')).toBeNull()
  })

  it('고르는 동안 막힌 버튼에서 빠진 초점을 본문에 되돌린다', async () => {
    const { user, services } = open()
    let choose: (result: Result) => void = () => {}
    services.capture.selectScreen = () => new Promise((resolve) => (choose = resolve))
    await user.click(button('화면 선택'))
    // 브라우저는 막힌 버튼에서 초점을 뺀다. jsdom은 그대로 두므로 직접 뺀다.
    button('화면 선택').blur()
    choose('failed')
    await screen.findByRole('alert')
    expect(document.activeElement?.id).toBe('content')
  })

  it('고르면 이 화면에서 위치 맞추기로 넘어간다', async () => {
    const { user } = open()
    await user.click(button('화면 선택'))
    expect(await screen.findByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeTruthy()
    expect(window.location.pathname).toBe('/capture')
  })

  it('취소하면 기록판으로 돌아가고 직접 입력할 수 있다고 알린다', async () => {
    const { user, services } = open()
    services.capture.selectScreen = async () => 'cancelled'
    await user.click(button('화면 선택'))
    expect(await screen.findByText('화면을 연결하지 않았어요. 결과는 직접 입력할 수 있어요')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
  })

  it.each([
    ['blocked', '컴퓨터 설정이 이 브라우저의 화면 기록을 막고 있어요'],
    ['failed', '화면을 열지 못했어요'],
  ] as const)('%s: 이 화면에 남아 이유를 알리고 다시 시도하면 지운다', async (result, message) => {
    const { user, services } = open()
    services.capture.selectScreen = async () => result
    await user.click(button('화면 선택'))
    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(window.location.pathname).toBe('/capture')

    services.capture.selectScreen = () => new Promise(() => {})
    await user.click(button('화면 선택'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('연결이 끊긴 뒤', () => {
  it.each([
    ['user', '화면 공유가 끝났어요.'],
    ['system', '브라우저나 기기가 화면 공유를 끝냈어요.'],
    ['locked', '휴대폰을 잠가서 화면 공유가 끝났어요.'],
    ['error', '화면을 더 읽을 수 없어요.'],
    ['not-writer', '다른 탭에서 기록을 시작했어요.'],
  ] as const)('%s: 끊긴 이유를 위에 보여 주고 다시 고를 수 있다', async (lostReason, message) => {
    const { user, services } = open({ capture: { state: 'lost', lostReason, profileId: PROFILE_ID } })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('화면 연결이 끊겼어요')
    expect(alert.textContent).toContain(message)
    const select = vi.spyOn(services.capture, 'selectScreen')
    await user.click(button('화면 선택'))
    expect(select).toHaveBeenCalledWith(PROFILE_ID)
    expect(await screen.findByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeTruthy()
  })

  it('다시 고르다가 취소해도 기록판으로 돌아간다', async () => {
    const { user, services } = open({ capture: { state: 'lost', lostReason: 'user', profileId: PROFILE_ID } })
    services.capture.selectScreen = async () => 'cancelled'
    await user.click(button('화면 선택'))
    expect(await screen.findByText('화면을 연결하지 않았어요. 결과는 직접 입력할 수 있어요')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
  })
})
