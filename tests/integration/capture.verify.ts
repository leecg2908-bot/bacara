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
    expect(needs('capture_session')).toEqual(['state', 'profileId', 'preview', 'isBlack', 'board', 'candidates', 'minConfidence', 'relation'])
    const { services, user, frames } = await openApp('/capture')
    await user.click(await press('화면 선택'))
    await frames('BPPB')
    await user.click(await press('이 위치로 결과 확인'))
    await frames('BPPB')
    const session = services.capture.getSnapshot()
    for (const field of needs('capture_session')) expect(session).toHaveProperty(field)
    expect(session).toMatchObject({ state: 'syncing', isBlack: false, minConfidence: 1, relation: 'continues' })
    // 읽은 값이 그대로 화면에 나온다.
    expect(screen.getByText('화면에서 4판을 읽었어요')).toBeTruthy()
    expect(screen.getByRole('button', { name: '1열 1행 뱅커' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '2열 2행 플레이어' })).toBeTruthy()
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
