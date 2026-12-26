// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exactOdds, createShoeState, observeCards } from '@scoreboard/core'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { shoeOf, fakeServices } from '../../testing/fakeServices.ts'
import { PredictionPanel } from './PredictionPanel.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(text: string, signedIn = false, patch: Parameters<typeof shoeOf>[1] = {}) {
  const fake = fakeServices({ shoes: [shoeOf(text, patch)], account: signedIn ? { status: 'signed-in', email: 'a@example.com' } : { status: 'signed-out' } })
  const view = (rounds: readonly import('@scoreboard/core').Round[]) => (
    <ServicesContext value={fake.services}>
      <PredictionPanel rounds={rounds} />
    </ServicesContext>
  )
  const rounds = fake.services.recorder.getSnapshot().shoe?.rounds ?? []
  const result = render(view(rounds))
  return { user: userEvent.setup(), fake, rerender: (next: readonly import('@scoreboard/core').Round[]) => result.rerender(view(next)), rounds }
}

const recognition = (over: Record<string, unknown> = {}) => ({
  cards: [4, 1, 5, 2], winner: 'player', declaredWinner: 'player', playerPair: false, bankerPair: false, newShoe: false,
  minConfidence: 0.995, consistent: true, ...over,
})
const decisionResponse = (verdict: string, rec = recognition()) =>
  new Response(JSON.stringify({ recognition: rec, verdict }), { status: 200, headers: { 'content-type': 'application/json' } })
const errorResponse = (code: string, status: number) =>
  new Response(JSON.stringify({ error: { code } }), { status, headers: { 'content-type': 'application/json' } })
const clipFile = (type = 'video/mp4', size = 8) => new File([new Uint8Array(size)], 'round.mp4', { type })
const upload = (file: File) => fireEvent.change(screen.getByTestId('clip-input'), { target: { files: [file] } })

describe('PredictionPanel', () => {
  it('카드가 없으면 이론 확률과 고지 문구를 보여 준다', () => {
    open('BPB')
    const panel = screen.getByRole('region', { name: '다음 판 확률 계산 (실험)' })
    expect(panel.textContent).toContain('45.9%')
    expect(panel.textContent).toContain('기록된 카드가 없어 8덱 이론 확률')
    expect(panel.textContent).toContain('베팅을 권하지 않습니다')
    expect(panel.textContent).toContain('±1%p')
  })

  it('기록이 없어도 이론 확률을 보여 준다', () => {
    open('')
    expect(screen.getByText('기록된 카드가 없어 8덱 이론 확률을 보여 줘요')).toBeTruthy()
  })

  it('카드가 기록된 판은 남은 카드로 정확히 계산한다', () => {
    const base = shoeOf('B')
    const cards = [0, 0, 0, 0]
    const fake = fakeServices({ shoes: [shoeOf('')], account: { status: 'signed-out' } })
    render(
      <ServicesContext value={fake.services}>
        <PredictionPanel rounds={[{ ...base.rounds[0]!, cards }]} />
      </ServicesContext>,
    )
    const expected = exactOdds(observeCards(createShoeState(), cards).counts)
    const panel = screen.getByRole('region')
    expect(panel.textContent).toContain('카드 4장(1판)을 뺀 남은 412장')
    expect(panel.textContent).toContain(`${(expected.tie * 100).toFixed(1)}%`)
  })

  it('로그인하지 않으면 영상 읽기 대신 로그인 안내를 보여 준다', () => {
    open('BP', false)
    expect(screen.queryByRole('button', { name: '영상으로 판 읽기' })).toBeNull()
    expect(screen.getByText('로그인하면 판 영상을 읽어 카드를 기록할 수 있어요')).toBeTruthy()
  })

  it('영상을 고르기 전에 무엇을 Google에 보내는지 알린다', () => {
    open('', true)
    const button = screen.getByRole('button', { name: '영상으로 판 읽기' })
    const note = document.getElementById(button.getAttribute('aria-describedby') ?? '')
    expect(note?.textContent).toBe('고른 영상 전체를 Google에 보내 카드를 읽어요. 영상에 보이는 잔액이나 닉네임도 함께 보내져요.')
  })

  it('신뢰도가 높으면 영상을 읽어 카드와 함께 자동 기록한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('accept')))
    const { fake } = open('', true)
    upload(clipFile())
    expect(await screen.findByText('영상에서 읽은 판을 기록했어요')).toBeTruthy()
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body)) as { clip: string; mimeType: string }
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toBe('/api/v1/decision')
    expect(body.mimeType).toBe('video/mp4')
    expect(atob(body.clip)).toHaveLength(8)
    const [recorded] = fake.services.recorder.getSnapshot().shoe?.rounds ?? []
    expect(recorded).toMatchObject({ winner: 'player', cards: [4, 1, 5, 2], source: 'auto' })
  })

  it('애매하면 읽은 내용을 보여 주고 확인해야 기록한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('ask', recognition({ minConfidence: 0.95 }))))
    const { user, fake } = open('', true)
    upload(clipFile())
    expect(await screen.findByText('플레이어 4+5 · 뱅커 1+2 → 플레이어 (신뢰도 95.0%)')).toBeTruthy()
    expect(fake.services.recorder.getSnapshot().shoe?.rounds ?? []).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: '이대로 기록' }))
    const [recorded] = fake.services.recorder.getSnapshot().shoe?.rounds ?? []
    expect(recorded).toMatchObject({ cards: [4, 1, 5, 2], source: 'confirmed' })
  })

  it('카드 승자와 영상 승자가 다르면 경고를 보여 주고 취소할 수 있다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('ask', recognition({ declaredWinner: 'banker', consistent: false }))))
    const { user, fake } = open('', true)
    upload(clipFile())
    expect(await screen.findByText(/카드로 계산한 승자와 영상이 말하는 승자가 달라요/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '취소' }))
    expect(screen.queryByText('이렇게 읽었어요. 맞으면 기록하세요')).toBeNull()
    expect(fake.services.recorder.getSnapshot().shoe?.rounds ?? []).toHaveLength(0)
  })

  it('거절된 인식은 기록하지 않고 안내한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('reject', recognition({ minConfidence: 0.5 }))))
    const { fake } = open('', true)
    upload(clipFile())
    expect(await screen.findByText('영상에서 카드를 확실하게 읽지 못했어요')).toBeTruthy()
    expect(fake.services.recorder.getSnapshot().shoe?.rounds ?? []).toHaveLength(0)
  })

  it('서버가 accept라 해도 카드가 룰에 어긋나면 받아들이지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('accept', recognition({ cards: [1, 3, 2, 4, 6, 5] }))))
    const { fake } = open('', true)
    upload(clipFile())
    expect(await screen.findByText('지금은 영상 분석을 쓸 수 없어요')).toBeTruthy()
    expect(fake.services.recorder.getSnapshot().shoe?.rounds ?? []).toHaveLength(0)
  })

  it('서버가 accept라 해도 신뢰도가 낮으면 확인을 거친다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('accept', recognition({ minConfidence: 0.95 }))))
    open('', true)
    upload(clipFile())
    expect(await screen.findByRole('button', { name: '이대로 기록' })).toBeTruthy()
  })

  it('서버 설정이 없거나 실패하면 안내한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse('NOT_CONFIGURED', 503)))
    open('', true)
    upload(clipFile())
    expect(await screen.findByText('서버에 영상 분석이 연결되지 않았어요')).toBeTruthy()
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse('DECISION_UNAVAILABLE', 502)))
    upload(clipFile())
    expect(await screen.findByText('지금은 영상 분석을 쓸 수 없어요')).toBeTruthy()
  })

  it('지원하지 않는 형식이나 너무 큰 파일은 서버로 보내지 않는다', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    open('', true)
    upload(clipFile('image/png'))
    expect(await screen.findByText('MP4 또는 WebM 영상만 읽을 수 있어요')).toBeTruthy()
    upload(clipFile('video/mp4', 25 * 1024 * 1024 + 1))
    await waitFor(() => expect(screen.getByText('영상이 너무 커요 (최대 25MB)')).toBeTruthy())
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
