// @vitest-environment jsdom
// 안드로이드 앱에서 화면을 고른 뒤부터 자동 기록까지. 화면을 읽는 것은 라이브 앱이 앞에 있을 때뿐이다.
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { boardOf } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const PROFILE_ID = SCREEN_PROFILES[0]!.id
const SIZE = { width: 1080, height: 2400 }
const region = { x: 0.1, y: 0.6, width: 0.8, height: 0.1 }
const read: Partial<FakeSession> = { region, board: boardOf('BPT'), candidates: [winnersOf('BPT')], relation: 'continues' }

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(capture: Partial<FakeSession> = {}, options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices({ android: {}, capture: { profileId: PROFILE_ID, ...capture }, ...options })
  const leave = vi.spyOn(fake.services.android!, 'leave')
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  const { session } = fake.screen
  return { ...fake, leave, change: (value: Partial<FakeSession>) => act(() => session.set({ ...session.getSnapshot(), ...value })), user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name })
const goLive = () => screen.queryByRole('heading', { name: '라이브 앱으로 이동해 주세요' })
const currentStep = () => within(screen.getByRole('list', { name: '연결 단계' })).getAllByRole('listitem').find((step) => step.getAttribute('aria-current'))?.textContent

describe('화면 선택', () => {
  it('브라우저와 탭 대신 안드로이드가 물어보는 것과 앱 하나를 고르는 것을 안내한다', async () => {
    const { user, services } = open()
    services.capture.selectScreen = () => new Promise(() => {})
    const main = screen.getByRole('main')
    expect(main.textContent).toContain('안드로이드가 공유할 화면을 물어봐요')
    expect(main.textContent).toContain('떠 있는 창이 로드를 가려도 계속 읽을 수 있어요')
    expect(main.textContent).not.toMatch(/브라우저|탭|PC/)
    await user.click(button('화면 선택'))
    expect(screen.getByText('안드로이드가 띄운 창에서 공유할 화면을 골라 주세요')).toBeTruthy()
    expect(main.textContent).not.toMatch(/브라우저|탭|PC/)
  })

  it('거절하면 기록판으로 돌아가고 직접 입력할 수 있다고 알린다', async () => {
    const { user, services } = open()
    services.capture.selectScreen = async () => 'cancelled'
    await user.click(button('화면 선택'))
    expect(await screen.findByText('화면을 연결하지 않았어요. 결과는 직접 입력할 수 있어요')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
  })

  it('안드로이드가 공유를 끝냈으면 브라우저 이야기를 하지 않는다', () => {
    open({ state: 'lost', lostReason: 'system' })
    expect(screen.getByRole('alert').textContent).toContain('안드로이드가 화면 공유를 끝냈어요.')
  })
})

describe('라이브 화면을 아직 받지 못했을 때', () => {
  it.each([
    ['아무 장면도 받지 못함', {}],
    ['우리 앱이 화면을 다 가림', { sourceSize: SIZE, isCovered: true }],
    ['위치를 다시 맞추려고 앱에 왔음', { sourceSize: SIZE, isCovered: true, region }],
  ] as Array<[string, Partial<FakeSession>]>)('%s: 영역 맞추기 대신 라이브 앱으로 가라고 하고, 누를 때만 떠난다', async (_, capture) => {
    const { user, leave } = open({ state: 'calibrating', ...capture })
    expect(goLive()).toBeTruthy()
    expect(screen.getByText(/떠 있는 창이 나타나면 거기서 자동 기록을 시작할 수 있어요/)).toBeTruthy()
    expect(screen.queryByLabelText('공유한 화면')).toBeNull()
    expect(currentStep()).toContain('위치 맞추기')
    expect(leave).not.toHaveBeenCalled()
    await user.click(button('라이브 앱으로 이동'))
    expect(leave).toHaveBeenCalledOnce()
  })

  it('라이브 화면을 받으면 영역 맞추기로 넘어가고 초점을 잃지 않는다', async () => {
    const { change } = open({ state: 'calibrating', sourceSize: SIZE, isCovered: true })
    button('라이브 앱으로 이동').focus()
    change({ isCovered: false, ...read })
    expect(goLive()).toBeNull()
    expect(screen.getByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('저장된 자리로 바로 결과를 확인할 차례여도 읽은 것이 없으면 라이브 앱으로 가라고 한다', () => {
    const { change } = open({ state: 'syncing', sourceSize: SIZE, isCovered: true, region })
    expect(goLive()).toBeTruthy()
    change({ isCovered: false, ...read })
    expect(screen.getByRole('heading', { name: '읽은 결과를 확인해 주세요' })).toBeTruthy()
  })

})

describe('영역을 맞추는 중', () => {
  it('떠 있는 창이 맞추는 자리를 가리면 앞서 읽은 결과 대신 이유를 알리고, 미리보기는 그대로 둔다', async () => {
    const { change, user, leave } = open({ state: 'calibrating', sourceSize: SIZE, ...read })
    expect(screen.getByText('로드 판이 읽혀요')).toBeTruthy()
    change({ isCovered: true })
    expect(screen.getByLabelText('공유한 화면')).toBeTruthy()
    expect(screen.queryByText('로드 판이 읽혀요')).toBeNull()
    expect(screen.getByText(/떠 있는 창이 이 자리를 가려서 읽지 못했어요/)).toBeTruthy()
    await user.click(button('라이브 앱으로 이동'))
    expect(leave).toHaveBeenCalledOnce()
  })

  it('방향키 대신 화살표 버튼으로 옮기는 방법을 알린다', () => {
    open({ state: 'calibrating', sourceSize: SIZE, ...read })
    expect(screen.getByRole('main').textContent).toContain('화살표 버튼')
    expect(screen.getByRole('main').textContent).not.toMatch(/방향키|Shift/)
  })
})

describe('자동 기록 중', () => {
  it('앱을 보는 동안에는 멈춘다고 알리고, 누르면 라이브 앱으로 간다', async () => {
    const { user, leave } = open({ state: 'tracking', isCovered: true })
    expect(screen.getByRole('heading', { name: '잠시 멈췄어요' })).toBeTruthy()
    expect(screen.getByText('앱을 보는 동안에는 기록을 멈춰요. 라이브 앱으로 돌아가면 이어서 기록해요.')).toBeTruthy()
    expect(screen.queryByText(/자동 기록은 계속돼요/)).toBeNull()
    await user.click(button('라이브 앱으로'))
    expect(leave).toHaveBeenCalledOnce()
  })

  it('화면을 나눠 라이브 앱과 나란히 보면 멈췄다고 하지 않는다', () => {
    open({ state: 'tracking' })
    expect(screen.getByRole('heading', { name: '자동 기록 중' })).toBeTruthy()
    const main = screen.getByRole('main').textContent
    expect(main).toContain('자동 기록은 계속돼요')
    expect(main).not.toMatch(/탭|앱을 보는 동안에는/)
    expect(screen.queryByRole('button', { name: '라이브 앱으로' })).toBeNull()
  })

  it('확인 요청이면 멈춘 이유를 먼저 알린다', () => {
    open({ state: 'hold', holdReason: 'mismatch', isCovered: true })
    expect(screen.getByRole('heading', { name: '확인이 필요해요' })).toBeTruthy()
    expect(screen.getByText('화면과 내 기록이 달라서 자동 기록을 멈췄어요.')).toBeTruthy()
    expect(screen.queryByText(/앱을 보는 동안에는/)).toBeNull()
  })
})

describe('세 언어', () => {
  const STATES: Record<string, Parameters<typeof fakeServices>[0]> = {
    권한: { android: { canOverlay: false } },
    선택: { capture: { state: 'lost', lostReason: 'system', profileId: PROFILE_ID } },
    라이브로: { capture: { state: 'calibrating', profileId: PROFILE_ID } },
    가려짐: { capture: { state: 'calibrating', profileId: PROFILE_ID, sourceSize: SIZE, ...read, isCovered: true } },
    기록중: { capture: { state: 'tracking', profileId: PROFILE_ID, isCovered: true } },
  }
  it.each(Object.entries(STATES).flatMap(([name, options]) => (['en', 'zh-Hans'] as const).map((locale) => ({ name, locale, options }))))(
    '$name 상태를 $locale로 바꾸면 한국어가 남지 않는다',
    ({ locale, options }) => {
      open({}, { ...options, settings: { locale } })
      expect(screen.getByRole('main').textContent).not.toMatch(/[가-힣]/)
    },
  )
})
