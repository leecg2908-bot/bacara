// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { Calibration, ScreenProfile } from '@scoreboard/vision'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const FIRST: ScreenProfile = { ...SCREEN_PROFILES[0]!, id: 'first', name: '첫 화면', status: 'experimental', columns: 41 }
const SECOND: ScreenProfile = { ...FIRST, id: 'second', name: '둘째 화면', status: 'supported', columns: 30 }
const PAUSED: ScreenProfile = { ...FIRST, id: 'paused', name: '셋째 화면', enabled: false }
const profiles = [FIRST, SECOND, PAUSED]
const area = (profileId: string, savedAt: number): Calibration => ({
  id: `area-${savedAt}`,
  profileId,
  region: { x: 0.2, y: 0.6, width: 0.5, height: 0.25 },
  sourceSize: { width: 1280, height: 720 },
  savedAt,
})

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices({ profiles, ...options })
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, user: userEvent.setup() }
}
const select = () => screen.getByRole('combobox', { name: '화면 종류' }) as HTMLSelectElement

describe('화면 종류', () => {
  it('지원 정도를 이름과 함께 보여 주고 꺼진 것은 고를 수 없다', () => {
    open()
    const options = within(select()).getAllByRole('option') as HTMLOptionElement[]
    expect(options.map((option) => [option.textContent, option.disabled])).toEqual([
      ['첫 화면 · 직접 맞추기(실험)', false],
      ['둘째 화면 · 정식 지원', false],
      ['셋째 화면 · 잠시 중단', true],
    ])
  })

  it('고른 화면이 읽는 로드와 열 수를 알리고, 실험 중이면 결과를 확인하라고 한다', async () => {
    const { user } = open()
    expect(screen.getByText(/대로가 41열까지 보이는 화면/)).toBeTruthy()
    expect(screen.getByText(/아직 충분히 확인하지 못한 화면이에요/)).toBeTruthy()
    await user.selectOptions(select(), 'second')
    expect(screen.getByText(/대로가 30열까지 보이는 화면/)).toBeTruthy()
    expect(screen.queryByText(/아직 충분히 확인하지 못한 화면이에요/)).toBeNull()
  })

  it('고른 화면으로 선택 창을 연다', async () => {
    const { user, services } = open()
    const pick = vi.spyOn(services.capture, 'selectScreen')
    await user.selectOptions(select(), 'second')
    await user.click(screen.getByRole('button', { name: '화면 선택' }))
    expect(pick).toHaveBeenCalledWith('second')
  })

  it('위치를 맞추는 중에 바꾸면 그 화면에 맞춰 다시 읽는다', async () => {
    const { user, services } = open({ capture: { state: 'calibrating', profileId: 'first' } })
    const setProfile = vi.spyOn(services.capture, 'setProfile')
    await user.selectOptions(select(), 'second')
    expect(setProfile).toHaveBeenCalledExactlyOnceWith('second')
    expect(select().value).toBe('second')
  })
})

describe('검은 화면에서', () => {
  it('다른 화면 종류를 고르고 다시 연결하면 그것으로 연다', async () => {
    const { user, services } = open({ capture: { state: 'syncing', profileId: 'first', isBlack: true } })
    const pick = vi.spyOn(services.capture, 'selectScreen')
    await user.selectOptions(select(), 'second')
    await user.click(screen.getByRole('button', { name: '다른 화면 선택' }))
    expect(pick).toHaveBeenCalledWith('second')
  })
})

describe('처음 고른 값', () => {
  it.each<[string, string, Parameters<typeof fakeServices>[0]]>([
    ['연결했던 화면이 먼저다', 'second', { capture: { state: 'lost', lostReason: 'user', profileId: 'second' }, calibrations: [area('first', 2)] }],
    ['그다음은 가장 최근에 맞춘 화면이다', 'second', { calibrations: [area('second', 2), area('first', 1)] }],
    ['앱에서 빠진 화면은 건너뛴다', 'second', { calibrations: [area('사라진 화면', 3), area('second', 2)] }],
    ['맞춘 적이 없으면 켜져 있는 첫 화면이다', 'second', { profiles: [PAUSED, SECOND, FIRST] }],
    ['모두 꺼져 있으면 첫 화면이다', 'paused', { profiles: [PAUSED, { ...SECOND, enabled: false }] }],
  ])('%s', (_, expected, options) => {
    open(options)
    expect(select().value).toBe(expected)
  })
})
