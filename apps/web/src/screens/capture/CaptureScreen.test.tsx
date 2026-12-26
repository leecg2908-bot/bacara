// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { ScreenProfile } from '@scoreboard/vision'
import { winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { boardOf } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const PROFILE = SCREEN_PROFILES[0]!
const PROFILE_ID = PROFILE.id
const OTHER: ScreenProfile = { ...PROFILE, id: 'other', name: '다른 화면', status: 'supported' }
const off = (profile: ScreenProfile): ScreenProfile => ({ ...profile, enabled: false })
type Options = NonNullable<Parameters<typeof fakeServices>[0]>
const calibrating: Options['capture'] = { state: 'calibrating', profileId: PROFILE_ID, region: { x: 0.2, y: 0.6, width: 0.5, height: 0.25 } }
const syncing: Options['capture'] = { ...calibrating, state: 'syncing', board: boardOf('BPT'), candidates: [winnersOf('BPT')], relation: 'continues' }

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(options: Options = {}, strict = false) {
  const fake = fakeServices(options)
  const app = (screen: ReactNode) => (
    <ServicesContext value={fake.services}>
      <ToastProvider>{screen}</ToastProvider>
    </ServicesContext>
  )
  const tree = app(<CaptureScreen />)
  const { rerender } = render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  return { ...fake, leave: () => rerender(app(null)), user: userEvent.setup() }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const steps = () => within(screen.getByRole('list', { name: '연결 단계' }))
const currentStep = () => steps().getAllByRole('listitem').find((step) => step.getAttribute('aria-current') === 'step')?.textContent
const doneSteps = () => steps().getAllByRole('listitem').filter((step) => step.textContent?.includes('끝남')).length
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)))

describe('단계 표시', () => {
  it.each([
    ['화면 선택', 0, {}],
    ['위치 맞추기', 1, { capture: calibrating }],
    ['결과 확인', 2, { capture: syncing }],
  ] as Array<[string, number, Options]>)('%s 단계를 알리고, 끝난 단계만 버튼이다', (name, done, options) => {
    open(options)
    expect(currentStep()).toContain(name)
    expect(doneSteps()).toBe(done)
    expect(steps().queryAllByRole('button')).toHaveLength(done)
  })

  it('자동 기록 중에는 모두 끝난 모양이고 누를 수 없다', () => {
    open({ capture: { state: 'tracking', profileId: PROFILE_ID } })
    expect(currentStep()).toBeUndefined()
    expect(doneSteps()).toBe(3)
    expect(steps().queryAllByRole('button')).toHaveLength(0)
  })

  it('끝난 위치 맞추기를 누르면 그 단계로 돌아가고 본문으로 초점을 옮긴다', async () => {
    const { user } = open({ capture: syncing })
    await user.click(steps().getByRole('button', { name: /위치 맞추기/ }))
    expect(currentStep()).toContain('위치 맞추기')
    // 누른 버튼이 사라지므로 초점을 잃지 않게 한다.
    expect(document.activeElement?.id).toBe('content')
  })

  it('끝난 화면 선택을 누르면 화면을 다시 고르고, 취소하면 지금 단계에 그대로 있는다', async () => {
    const { user, services, screen: capture } = open({ capture: syncing })
    const select = vi.fn(async () => 'cancelled' as const)
    services.capture.selectScreen = select
    await user.click(steps().getByRole('button', { name: /화면 선택/ }))
    expect(select).toHaveBeenCalledExactlyOnceWith(PROFILE_ID)
    expect(currentStep()).toContain('결과 확인')
    expect(window.location.pathname).toBe('/capture')
    expect(screen.queryByText(/화면을 연결하지 않았어요/)).toBeNull()

    services.capture.selectScreen = async () => 'failed'
    await user.click(steps().getByRole('button', { name: /화면 선택/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('화면을 열지 못했어요')
    // 이어서 하던 단계를 옮기면 지난 실패는 남기지 않는다.
    act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'calibrating' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

it('첫 장면을 기다리는 동안에도 영역 맞추기를 보여 준다', () => {
  open({ capture: { state: 'calibrating', profileId: PROFILE_ID } })
  expect(screen.getByText('화면에서 로드 판을 찾고 있어요')).toBeTruthy()
  expect(currentStep()).toContain('위치 맞추기')
})

describe('사용할 수 없는 화면', () => {
  it('미지원 브라우저에서는 시작 버튼 대신 지원 브라우저를 안내한다', async () => {
    const { user } = open({ device: { canCapture: false, platform: 'mobile-web' } })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('PC의 Chrome이나 Edge에서 사용할 수 있어요')
    expect(screen.queryByRole('button', { name: '화면 선택' })).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(currentStep()).toContain('화면 선택')
    await user.click(within(alert).getByRole('link', { name: '기록판으로' }))
    expect(window.location.pathname).toBe('/')
  })

  it.each(['calibrating', 'syncing'] as const)('%s 중에 검게 나오면 이유를 알리고 위치 맞추기로 넘어가지 않는다', async (state) => {
    const { user, services } = open({ capture: { ...syncing, state, isBlack: true } })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('이 화면은 읽을 수 없어요. 수동으로 입력해 주세요')
    expect(within(alert).getByRole('link', { name: '기록판으로' })).toBeTruthy()
    expect(currentStep()).toContain('화면 선택')
    expect(screen.queryByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '읽은 결과를 확인해 주세요' })).toBeNull()

    const select = vi.spyOn(services.capture, 'selectScreen')
    await user.click(within(alert).getByRole('button', { name: '다른 화면 선택' }))
    expect(select).toHaveBeenCalledWith(PROFILE_ID)
    expect(await screen.findByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeTruthy()
  })

  it('화면을 연 사이에 프로필이 꺼지면 이유를 안내하고 시작 버튼을 없앤다', () => {
    const { screen: capture } = open()
    expect(button('화면 선택')).toBeTruthy()
    act(() => capture.profiles.set([off(PROFILE)]))
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('이 화면의 자동 인식을 잠시 중단했어요')
    expect(within(alert).getByRole('link', { name: '기록판으로' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '화면 선택' })).toBeNull()
  })

  it('꺼진 프로필 대신 다른 프로필을 고르면 그것으로 시작한다', async () => {
    const { user, services } = open({ profiles: [off(PROFILE), OTHER], capture: { state: 'lost', lostReason: 'profile-off', profileId: PROFILE_ID } })
    expect(screen.queryByRole('button', { name: '화면 선택' })).toBeNull()
    await user.selectOptions(screen.getByRole('combobox', { name: '화면 종류' }), 'other')
    const select = vi.spyOn(services.capture, 'selectScreen')
    await user.click(button('화면 선택'))
    expect(select).toHaveBeenCalledWith('other')
  })

  it('화면을 열 때 꺼진 프로필을 다시 확인한다', () => {
    const fake = fakeServices()
    const refresh = vi.spyOn(fake.services.profiles, 'refresh')
    render(
      <ServicesContext value={fake.services}>
        <ToastProvider>
          <CaptureScreen />
        </ToastProvider>
      </ServicesContext>,
    )
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('화면을 벗어날 때', () => {
  // 자동 기록 중에 위치를 다시 맞추다가 나가도 이 경우다. 자동 기록이 꺼진 것을 모르면 판을 놓친다.
  it.each(['calibrating', 'syncing'] as const)('%s이면 공유를 끝내고 알린다', async (state) => {
    const { leave, screen: capture } = open({ capture: { ...syncing, state } })
    leave()
    await waitFor(() => expect(capture.session.getSnapshot().state).toBe('idle'))
    expect(await screen.findByText('화면 연결을 끝냈어요. 자동으로 기록하려면 다시 연결해 주세요')).toBeTruthy()
  })

  it.each(['tracking', 'hold'] as const)('%s이면 자동 기록을 그대로 둔다', async (state) => {
    const { leave, services } = open({ capture: { state, profileId: PROFILE_ID } })
    const stop = vi.spyOn(services.capture, 'stop')
    leave()
    await settle()
    expect(stop).not.toHaveBeenCalled()
    expect(document.querySelector('.toast')).toBeNull()
  })

  it('선택 창을 기다리는 중이면 그만두고, 뒤늦은 결과로 이동하거나 알리지 않는다', async () => {
    const { user, leave, services } = open()
    let cancel: () => void = () => {}
    services.capture.selectScreen = () => new Promise((resolve) => (cancel = () => resolve('cancelled')))
    const stop = vi.spyOn(services.capture, 'stop')
    await user.click(button('화면 선택'))
    leave()
    window.history.replaceState(null, '', '/shoes')
    await waitFor(() => expect(stop).toHaveBeenCalled())
    cancel()
    await settle()
    expect(window.location.pathname).toBe('/shoes')
    expect(document.querySelector('.toast')).toBeNull()
  })

  it('개발 모드에서 React가 화면을 떼었다 다시 붙여도 공유를 끝내지 않는다', async () => {
    const { screen: capture } = open({ capture: calibrating }, true)
    await settle()
    expect(capture.session.getSnapshot().state).toBe('calibrating')
  })
})

describe('자동 기록 중', () => {
  it('상태를 알리고 기록판으로 가거나 위치를 다시 맞출 수 있다', async () => {
    const { user } = open({ capture: { state: 'tracking', profileId: PROFILE_ID } })
    expect(screen.getByText('자동 기록 중')).toBeTruthy()
    expect(screen.getByText(/다른 화면으로 옮겨도 자동 기록은 계속돼요/)).toBeTruthy()
    expect(screen.getByText(/탭을 닫으면 끝나요/)).toBeTruthy()
    expect(screen.getByRole('link', { name: '기록판으로' }).getAttribute('href')).toBe('/')
    await user.click(button('위치 다시 맞추기'))
    expect(currentStep()).toContain('위치 맞추기')
  })

  it('확인 요청으로 멈춘 동안에는 계속된다고 말하지 않는다', () => {
    open({ capture: { state: 'hold', holdReason: 'mismatch', profileId: PROFILE_ID } })
    expect(screen.getByText('확인이 필요해요')).toBeTruthy()
    expect(screen.getByText('화면과 내 기록이 달라서 자동 기록을 멈췄어요.')).toBeTruthy()
    expect(screen.queryByText(/자동 기록은 계속돼요/)).toBeNull()
  })

  it('자동 인식을 끄면 알리고 다시 고를 수 있다', async () => {
    const { user, screen: capture } = open({ capture: { state: 'tracking', profileId: PROFILE_ID } })
    await user.click(button('자동 인식 끄기'))
    expect(capture.session.getSnapshot().state).toBe('idle')
    expect(screen.getByText('자동 인식을 껐어요. 결과를 직접 입력해 주세요')).toBeTruthy()
    expect(button('화면 선택')).toBeTruthy()
  })
})

describe('세 언어', () => {
  const STATES: Record<string, Options> = {
    선택: { capture: { state: 'lost', lostReason: 'user', profileId: PROFILE_ID } },
    미지원: { device: { canCapture: false } },
    검은화면: { capture: { ...calibrating, isBlack: true } },
    꺼짐: { profiles: [off(PROFILE)] },
    맞추기: { capture: { ...syncing, state: 'calibrating' } },
    다름: { capture: { ...syncing, relation: 'differs', candidates: ['BPT', 'BTP'].map(winnersOf) } },
    기록중: { capture: { state: 'tracking', profileId: PROFILE_ID } },
  }
  it.each(Object.entries(STATES).flatMap(([name, options]) => (['en', 'zh-Hans'] as const).map((locale) => ({ name, locale, options }))))(
    '$name 상태를 $locale로 바꾸면 한국어가 남지 않는다',
    ({ locale, options }) => {
      open({ ...options, settings: { locale } })
      expect(document.querySelector('main')?.textContent).not.toMatch(/[가-힣]/)
    },
  )
})
