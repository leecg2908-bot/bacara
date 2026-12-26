// @vitest-environment jsdom
// P3-S2-V 화면 연결 연결점 검증. 화면 공유만 가짜로 두고 실제 데이터 계층과 앱 전체를 연결한다.
import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { neededBy, openApp, startRecording, useCaptureApp } from './captureApp.ts'

useCaptureApp()
const needs = neededBy('capture')
const press = (name: string) => screen.findByRole('button', { name })
const onBoard = async () => {
  expect(window.location.pathname).toBe('/')
  expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
}

describe('Field Coverage', () => {
  it('capture_session', async () => {
    // 멈추거나 끊긴 이유와 읽지 못한 이유, 물어볼 타이의 자리는 그 상태가 되어야 생긴다.
    const reasons = ['lostReason', 'holdReason', 'problem', 'tiePlan']
    const always = ['state', 'profileId', 'preview', 'sourceSize', 'region', 'isBlack', 'isCovered', 'board', 'candidates', 'minConfidence', 'relation']
    expect(needs('capture_session').toSorted()).toEqual([...always, ...reasons].toSorted())
    const { services, user, frames } = await openApp('/capture')
    await user.click(await press('화면 선택'))
    await frames('BPPB')
    await user.click(await press('이 위치로 결과 확인'))
    await frames('BPPB')
    const session = services.capture.getSnapshot()
    for (const field of always) expect(session).toHaveProperty(field)
    expect(session).toMatchObject({ state: 'syncing', isBlack: false, isCovered: false, minConfidence: 1, relation: 'continues' })
    // 읽은 값이 그대로 화면에 나온다.
    expect(screen.getByText('화면에서 4판을 읽었어요')).toBeTruthy()
    expect(screen.getByRole('button', { name: '1열 1행 뱅커' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '2열 2행 플레이어' })).toBeTruthy()
  })

  it('capture_session.tiePlan: 물은 자리를 모두 정하면 그 순서로 저장된다', async () => {
    const code = 'BPPTTBTPPBBTTTPBPTBB'
    const { services, user, frames } = await openApp('/capture')
    await user.click(await press('화면 선택'))
    await frames(code)
    await user.click(await press('이 위치로 결과 확인'))
    await frames(code)
    const { tiePlan, problem } = services.capture.getSnapshot()
    expect(problem).toBe('too-many-ties')
    expect(tiePlan).toMatchObject({ total: 7 })
    expect(screen.getAllByRole('button', { name: /타이 늘리기$/ })).toHaveLength(tiePlan!.spots.length)
    for (const place of ['2열 2행 플레이어', '5열 2행 뱅커', '5열 2행 뱅커']) await user.click(await press(`${place} 다음: 타이 늘리기`))
    await user.click(await press('자동 기록 시작'))
    await waitFor(async () => expect((await services.shoes.getActive())?.rounds.map((round) => round.winner[0]!.toUpperCase()).join('')).toBe(code))
  })

  it('screen_profiles', async () => {
    const fields = needs('screen_profiles')
    expect(fields).toEqual(['id', 'name', 'status', 'readTarget', 'columns', 'enabled'])
    const { services } = await openApp('/capture')
    const profile = services.profiles.getSnapshot()[0]!
    for (const field of fields) expect(profile).toHaveProperty(field)
    expect(await screen.findByRole('option', { name: new RegExp(profile.name) })).toHaveProperty('value', profile.id)
    expect(screen.getByText(new RegExp(`${profile.columns}열`))).toBeTruthy()
  })

  it('calibrations: 맞춘 위치를 저장하고 다음 연결에서 쓴다', async () => {
    const fields = needs('calibrations')
    expect(fields).toEqual(['id', 'profileId', 'region', 'sourceSize'])
    const { services, shared, user, frames } = await openApp('/capture')
    await user.click(await press('화면 선택'))
    await frames('BPP')
    await user.click(await press('이 위치로 결과 확인'))
    await waitFor(() => expect(services.calibrations.getSnapshot()).toHaveLength(1))
    const [area] = services.calibrations.getSnapshot()
    for (const field of fields) expect(area).toHaveProperty(field)
    expect(area).toMatchObject({ sourceSize: shared.size, region: services.capture.getSnapshot().region })

    act(() => services.capture.stop())
    // 로드 판을 다시 찾지 못해도 저장한 자리로 바로 결과를 확인한다.
    shared.located = null
    await user.click(await press('화면 선택'))
    await frames('BPP')
    expect(services.capture.getSnapshot()).toMatchObject({ state: 'syncing', region: area!.region })
    expect(screen.getByText('화면에서 3판을 읽었어요')).toBeTruthy()
  })

  it('device_status', async () => {
    expect(needs('device_status')).toEqual(['canCapture', 'platform'])
    const { services } = await openApp('/capture')
    expect(services.device.getSnapshot()).toMatchObject({ canCapture: true, platform: 'desktop-web' })
  })

  it('shoes: 읽은 판을 지금 슈에 이어 붙인다', async () => {
    expect(needs('shoes')).toEqual(['id', 'rounds'])
    const app = await openApp('/capture', { mine: 'BP' })
    const { shoe } = app.services.recorder.getSnapshot()
    for (const field of needs('shoes')) expect(shoe).toHaveProperty(field)
    await startRecording(app, 'BPPB')
    expect(app.recorded()).toBe('BPPB')
    expect(app.services.recorder.getSnapshot().shoe!.id).toBe(shoe!.id)
  })
})

describe('안드로이드', () => {
  it('android_permission → /: 권한을 거절해도 기록판에서 직접 입력할 수 있다', async () => {
    const { user, recorded } = await openApp('/capture', { android: { canOverlay: false } })
    await user.click(await screen.findByRole('link', { name: '직접 입력하기' }))
    await onBoard()
    await user.click(screen.getByRole('button', { name: '뱅커' }))
    expect(recorded()).toBe('B')
  })

  it('active_panel → /: 기록판에서도 멈춘 것을 알린다', async () => {
    const app = await openApp('/capture', { android: {} })
    await startRecording(app, 'BPPB')
    await act(async () => app.shared.cover())
    expect(app.services.capture.getSnapshot().isCovered).toBe(true)
    await app.user.click(await screen.findByRole('link', { name: '기록판으로' }))
    await onBoard()
    const bar = within(screen.getByRole('region', { name: '자동 인식' }))
    expect(bar.getByText('잠시 멈췄어요')).toBeTruthy()
    await app.user.click(bar.getByRole('button', { name: '라이브 앱으로' }))
    expect(app.services.android!.isFloating.getSnapshot()).toBe(true)
  })
})

describe('Navigation', () => {
  it('start_panel → /', async () => {
    const { user, frames, recorded } = await openApp('/capture')
    await user.click(await press('화면 선택'))
    await frames('BPPB')
    await user.click(await press('이 위치로 결과 확인'))
    await frames('BPPB')
    expect(recorded()).toBe('')
    await user.click(await press('자동 기록 시작'))
    await onBoard()
    expect(recorded()).toBe('BPPB')
    expect(screen.getByText('자동 기록 중')).toBeTruthy()
  })

  it.each(['지원하지 않는 브라우저', '검은 화면'])('unsupported_notice(%s) → /', async (reason) => {
    const { user, shared } = await openApp('/capture', { canCapture: reason === '검은 화면' })
    if (reason === '검은 화면') {
      await user.click(await press('화면 선택'))
      for (let index = 0; index < 3; index += 1) await act(async () => shared.frame(null, true))
    }
    const notice = await screen.findByRole('alert')
    await user.click(within(notice).getByRole('link', { name: '기록판으로' }))
    await onBoard()
  })

  it('screen_picker → /: 화면을 고르지 않으면 기록판으로 돌아간다', async () => {
    const { user, shared } = await openApp('/capture')
    shared.refuse = new DOMException('취소', 'NotAllowedError')
    await user.click(await press('화면 선택'))
    await onBoard()
    expect(shared.opened).toBe(1)
  })
})

it('공통 컴포넌트: legal_footer', async () => {
  await openApp('/capture')
  await press('화면 선택')
  const footer = within(screen.getByRole('contentinfo'))
  expect(footer.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/about', '/terms', '/privacy'])
})
