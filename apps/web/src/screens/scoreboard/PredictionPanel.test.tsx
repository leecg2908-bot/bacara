// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { shoeOf, fakeServices } from '../../testing/fakeServices.ts'
import { PredictionPanel } from './PredictionPanel.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(rounds: Parameters<typeof shoeOf>[0], signedIn = false) {
  const fake = fakeServices({ shoes: [shoeOf(rounds)], account: signedIn ? { status: 'signed-in', email: 'a@example.com' } : { status: 'signed-out' } })
  render(
    <ServicesContext value={fake.services}>
      <PredictionPanel rounds={fake.services.recorder.getSnapshot().shoe?.rounds ?? []} />
    </ServicesContext>,
  )
  return userEvent.setup()
}

const geminiResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('PredictionPanel', () => {
  it('기록한 판의 뱅커, 플레이어, 타이 추정 확률과 고지 문구를 보여 준다', () => {
    open('BPB')
    expect(screen.getByRole('heading', { name: '다음 판 확률 추정 (실험)' })).toBeTruthy()
    const panel = screen.getByRole('region', { name: '다음 판 확률 추정 (실험)' })
    expect(panel.textContent).toContain('뱅커')
    expect(panel.textContent).toMatch(/\d+\.\d%/)
    expect(panel.textContent).toContain('지난 결과는 다음 결과에 영향을 주지 않습니다')
    expect(panel.textContent).toContain('3판 기록 기준')
  })

  it('기록이 없으면 추정치 대신 안내를 보여 준다', () => {
    open('')
    expect(screen.getByText('판을 기록하면 추정치를 보여 줘요')).toBeTruthy()
  })

  it('로그인하지 않으면 모델 분석 대신 로그인 안내를 보여 준다', () => {
    open('BP', false)
    expect(screen.queryByRole('button', { name: 'Google 모델로 분석' })).toBeNull()
    expect(screen.getByText('로그인하면 Google 모델 분석을 쓸 수 있어요')).toBeTruthy()
  })

  it('로그인하면 Google 모델 추정치를 받아 함께 보여 준다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse({ probabilities: { banker: 0.5, player: 0.4, tie: 0.1 } })))
    const user = open('BP', true)
    await user.click(screen.getByRole('button', { name: 'Google 모델로 분석' }))
    expect(await screen.findByText('Google 모델 추정')).toBeTruthy()
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toBe('/api/v1/predict')
    expect(String((vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body)).toBe('{"winners":["banker","player"]}')
  })

  it('모델 분석이 실패하면 안내 문구를 보여 주고 추정치는 유지한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiResponse({ error: { code: 'NOT_CONFIGURED' } }, 503)))
    const user = open('BPB', true)
    await user.click(screen.getByRole('button', { name: 'Google 모델로 분석' }))
    expect(await screen.findByText('서버에 모델이 연결되지 않았어요. 위의 추정치를 봐 주세요.')).toBeTruthy()
    expect(screen.getByText('3판 기록 기준', { exact: false })).toBeTruthy()
  })
})
