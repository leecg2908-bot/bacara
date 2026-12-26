// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import { ServicesContext } from './app/ServicesContext.ts'
import { features } from './features.ts'
import { fakeServices, shoeOf } from './testing/fakeServices.ts'

const initialCapture = features.capture

beforeEach(() => {
  features.capture = initialCapture
  window.history.replaceState(null, '', '/')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  features.capture = initialCapture
  cleanup()
  vi.restoreAllMocks()
})

it('처음 여는 화면은 불러온 뒤에 본문으로 초점을 옮기고, 앱을 처음 켤 때는 옮기지 않는다', async () => {
  const user = userEvent.setup()
  render(
    <ServicesContext value={fakeServices({ settings: { onboardingAcceptedAt: 1 } }).services}>
      <App />
    </ServicesContext>,
  )
  expect(document.activeElement).toBe(document.body)

  // 기록판 말고는 처음 열 때 불러오므로, 누른 순간에는 옮길 본문이 아직 없다.
  for (const name of ['설정', '슈 기록', '기록판', '설정']) {
    await user.click(screen.getAllByRole('link', { name })[0]!)
    expect(await screen.findByRole('heading', { level: 1, name })).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id, name).toBe('content'))
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0)
  }
})

it('뒤로 가면 보던 자리로 돌아가고, 새로 여는 화면은 맨 위부터 보여 준다', async () => {
  const user = userEvent.setup()
  render(
    <ServicesContext value={fakeServices({ settings: { onboardingAcceptedAt: 1 } }).services}>
      <App />
    </ServicesContext>,
  )
  await user.click(screen.getAllByRole('link', { name: '설정' })[0]!)
  await screen.findByRole('heading', { level: 1, name: '설정' })
  const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(1234)
  await user.click(screen.getAllByRole('link', { name: '읽는 법' })[0]!)
  await screen.findByRole('heading', { level: 1, name: '안내와 약관' })
  await waitFor(() => expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0))
  scrollY.mockReturnValue(0)
  window.history.back()
  expect(await screen.findByRole('heading', { level: 1, name: '설정' })).toBeTruthy()
  await waitFor(() => expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1234))
})

it('화면 파일을 받지 못하면 알리고 새로고침하게 하며, 다른 화면은 계속 쓸 수 있다', async () => {
  const user = userEvent.setup()
  // React가 화면의 오류를 콘솔에도 적는다.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock('./screens/account/AccountScreen.tsx', () => Promise.reject(new Error('offline')))
  window.history.replaceState(null, '', '/account')
  render(
    <ServicesContext value={fakeServices({ settings: { onboardingAcceptedAt: 1 } }).services}>
      <App />
    </ServicesContext>,
  )
  expect(await screen.findByRole('heading', { level: 1, name: '화면을 불러오지 못했어요' })).toBeTruthy()
  const reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, reload })
  await user.click(screen.getByRole('button', { name: '새로고침' }))
  vi.unstubAllGlobals()
  expect(reload).toHaveBeenCalledOnce()
  await user.click(screen.getAllByRole('link', { name: '기록판' })[0]!)
  expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
})

it('저장하지 못한 판이 있는데 화면을 불러오지 못하면, 새로고침하기 전에 저장하도록 알린다', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock('./screens/account/AccountScreen.tsx', () => Promise.reject(new Error('offline')))
  window.history.replaceState(null, '', '/account')
  render(
    <ServicesContext value={fakeServices({ shoes: [shoeOf('BP')], device: { saveState: 'failed' } }).services}>
      <App />
    </ServicesContext>,
  )
  expect(await screen.findByRole('heading', { level: 1, name: '화면을 불러오지 못했어요' })).toBeTruthy()
  expect(within(screen.getByRole('alert')).getByRole('button', { name: 'JSON 내보내기' })).toBeTruthy()
})

it('화면이 그리다 오류를 내면 흰 화면 대신 알림으로 바뀌고, 다른 화면으로 옮기면 복구된다', async () => {
  const user = userEvent.setup()
  // React가 화면의 오류를 콘솔에도 적는다.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock('./screens/shoes/ShoeDetailScreen.tsx', () => ({
    ShoeDetailScreen: () => {
      throw new Error('깨진 화면')
    },
  }))
  window.history.replaceState(null, '', '/shoes/broken-id')
  render(
    <ServicesContext value={fakeServices({ settings: { onboardingAcceptedAt: 1 } }).services}>
      <App />
    </ServicesContext>,
  )
  expect(await screen.findByRole('heading', { level: 1, name: '화면을 불러오지 못했어요' })).toBeTruthy()

  // 경로가 바뀌면 ErrorBoundary가 key로 처음부터 다시 그려 다른 화면은 그대로 쓸 수 있다.
  await user.click(screen.getAllByRole('link', { name: '기록판' })[0]!)
  expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()

  // 깨진 화면으로 되돌아가도 앱 전체가 멈추지 않고 다시 알린다.
  window.history.back()
  expect(await screen.findByRole('heading', { level: 1, name: '화면을 불러오지 못했어요' })).toBeTruthy()
})

it('안드로이드 앱에서는 뒤로 가면 같은 화면이 창으로 바뀌고, 브라우저의 떠 있는 창은 열지 않는다', async () => {
  const user = userEvent.setup()
  const requestWindow = vi.fn(async () => window)
  window.documentPictureInPicture = { requestWindow }
  render(
    <ServicesContext value={fakeServices({ android: {} }).services}>
      <App />
    </ServicesContext>,
  )
  await user.click(screen.getByRole('button', { name: '떠 있는 창 열기' }))
  expect(screen.getByRole('dialog', { name: '떠 있는 창' })).toBeTruthy()
  expect(requestWindow).not.toHaveBeenCalled()
  Reflect.deleteProperty(window, 'documentPictureInPicture')
})

it('1차 선출시 모드(features.capture = false)에서는 자동 인식 진입점과 /capture 화면을 숨기고 수동 기록만 노출한다', async () => {
  features.capture = false
  const user = userEvent.setup()
  const { services } = fakeServices({ settings: { onboardingAcceptedAt: 1 }, device: { canCapture: true } })
  render(
    <ServicesContext value={services}>
      <App />
    </ServicesContext>,
  )
  expect(screen.queryByRole('button', { name: /자동|화면/ })).toBeNull()

  await user.click(screen.getAllByRole('link', { name: '설정' })[0]!)
  await screen.findByRole('heading', { level: 1, name: '설정' })
  expect(screen.queryByRole('heading', { level: 2, name: /자동 인식/ })).toBeNull()
  expect(screen.getByRole('heading', { level: 2, name: '데이터' })).toBeTruthy()

  cleanup()
  window.history.replaceState(null, '', '/capture')
  render(
    <ServicesContext value={services}>
      <App />
    </ServicesContext>,
  )
  expect(await screen.findByRole('heading', { level: 1, name: '페이지를 찾을 수 없어요' })).toBeTruthy()
})

describe('M-01 첫 방문 안내', () => {
  const first = () => fakeServices({ settings: { onboardingAcceptedAt: undefined } } as unknown as Parameters<typeof fakeServices>[0])
  const open = (services: ReturnType<typeof fakeServices>['services']) =>
    render(
      <ServicesContext value={services}>
        <App />
      </ServicesContext>,
    )

  it('확인하기 전에는 닫을 수 없고, 확인하면 시각을 저장한다', async () => {
    const user = userEvent.setup()
    const { services } = first()
    open(services)
    const dialog = within(screen.getByRole('dialog', { name: '시작하기 전에' }))
    expect(dialog.queryByRole('button', { name: '닫기' })).toBeNull()
    expect(dialog.getByText(/다음 결과를 예측하지 않습니다/)).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: /시작하기$/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(services.settings.getSnapshot().onboardingAcceptedAt).toBeGreaterThan(1)
  })

  it('언어를 고르면 문구가 바로 바뀐다', async () => {
    const user = userEvent.setup()
    open(first().services)
    await user.click(screen.getByRole('radio', { name: 'English' }))
    expect(screen.getByRole('dialog', { name: 'Before you start' })).toBeTruthy()
  })

  it('공유받은 주소로 바로 들어와도 확인 창이 뜬다', async () => {
    window.history.replaceState(null, '', '/shoes')
    open(first().services)
    expect(await screen.findByRole('dialog', { name: '시작하기 전에' })).toBeTruthy()
  })

  it('창이 안내하는 약관 화면은 확인 없이 읽을 수 있다', async () => {
    window.history.replaceState(null, '', '/terms')
    open(first().services)
    expect(await screen.findByRole('heading', { level: 1, name: '안내와 약관' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
