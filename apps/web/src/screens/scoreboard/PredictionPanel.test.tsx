// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exactOdds, createShoeState, observeCards } from '@scoreboard/core'
import { ServicesContext, useRecorder } from '../../app/ServicesContext.ts'
import { dictionaries } from '../../i18n/dictionary.ts'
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

const NO_ROUNDS: readonly import('@scoreboard/core').Round[] = []
function LivePanel() {
  return <PredictionPanel rounds={useRecorder().shoe?.rounds ?? NO_ROUNDS} />
}

/** 9가 8덱에 든 32장까지 나온 슈. 9가 한 장만 더 나오면 한 슈에서 나올 수 없는 기록이 된다. */
function openLive(settings: Parameters<typeof fakeServices>[0] = {}) {
  const shoe = shoeOf('T'.repeat(8))
  const rounds = shoe.rounds.map((round) => ({ ...round, cards: [9, 9, 9, 9] }))
  const fake = fakeServices({ shoes: [{ ...shoe, rounds }], account: { status: 'signed-out' }, ...settings })
  render(
    <ServicesContext value={fake.services}>
      <LivePanel />
    </ServicesContext>,
  )
  const { recorder } = fake.services
  const add = (winner: 'banker' | 'player' | 'tie', cards?: number[]) =>
    act(() => void recorder.record({ winner, playerPair: false, bankerPair: false, ...(cards && { cards }) }, 'confirmed'))
  return { recorder, add, warning: () => screen.getByRole('region').querySelector('.alert-warn') }
}

describe('PredictionPanel', () => {
  it('카드가 없으면 이론 확률과 고지 문구를 보여 준다', () => {
    open('BPB')
    const panel = screen.getByRole('region', { name: '다음 판 확률 계산 (실험)' })
    expect(panel.textContent).toContain('45.9%')
    expect(panel.textContent).toContain('기록된 카드가 없어 8덱 이론 확률')
    expect(panel.textContent).toContain('베팅을 권하지 않습니다')
    expect(panel.textContent).toContain('대개 기본 확률에서 ±1%p 안에 머물지만')
    expect(panel.textContent).toContain('슈 막바지에는 더 크게 움직일 수 있어요')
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

  it('남은 카드가 모자라 이론값으로 돌아가면 기록이 없다고 하지 않고 까닭을 알린다', () => {
    const base = shoeOf('B').rounds[0]!
    const deck = createShoeState().counts.flatMap((count, value) => new Array<number>(count).fill(value))
    const rounds = Array.from({ length: 103 }, (_, index) => ({ ...base, cards: deck.slice(index * 4, index * 4 + 4) }))
    const { rerender } = open('')
    rerender(rounds)
    const panel = screen.getByRole('region')
    expect(panel.textContent).toContain('45.9%')
    expect(panel.textContent).not.toContain('기록된 카드가 없어')
    expect(panel.textContent).toContain('기록한 카드를 빼면 4장만 남아 다음 판을 계산할 수 없어요. 8덱 이론 확률을 보여 줘요')
  })

  it('한 슈에서 나올 수 없는 카드가 기록되면 경고하고 이론값으로 돌아간다', () => {
    const { add, warning } = openLive()
    const panel = screen.getByRole('region')
    expect(warning()).toBeNull()
    expect(panel.textContent).toContain('카드 32장(8판)을 뺀 남은 384장')

    add('player', [9, 1, 0, 0])
    expect(warning()?.querySelector('strong')?.textContent).toBe('이 기록은 한 슈(8덱)에서 나올 수 없어요')
    expect(warning()?.textContent).toContain('두 슈가 섞였거나 카드를 잘못 읽었을 수 있어요')
    expect(warning()?.textContent).toContain('새 슈를 시작해 주세요')
    expect(warning()?.textContent).toContain('구슬판의 구슬을 누르면 그 판에 기록된 카드를 볼 수 있어요')
    expect(panel.textContent).toContain('45.9%')
    expect(panel.textContent).toContain('44.6%')
    expect(panel.textContent).toContain('9.5%')
    expect(panel.textContent).toContain('적힌 카드로는 바르게 계산할 수 없어 8덱 이론 확률을 보여 줘요')
    expect(panel.textContent).not.toContain('기록된 카드가 없어')
  })

  it('경고는 이미 있던 알림 영역에 한 번 들어가고 판을 더 넣어도 다시 그리지 않는다', () => {
    const { add, warning } = openLive()
    const live = screen.getByRole('status')
    expect(live.textContent).toBe('')
    add('player', [9, 1, 0, 0])
    const shown = warning()
    expect(live.contains(shown)).toBe(true)
    const changes = new MutationObserver(() => {})
    changes.observe(live, { childList: true, characterData: true, attributes: true, subtree: true })
    add('banker')
    add('banker', [1, 9, 0, 0])
    expect(screen.getByRole('status')).toBe(live)
    expect(warning()).toBe(shown)
    expect(changes.takeRecords()).toEqual([])
    changes.disconnect()
  })

  it('되돌리거나, 결과를 고쳐 카드가 지워지거나, 판을 지우거나, 새 슈를 시작하면 경고가 사라진다', async () => {
    const { recorder, add, warning } = openLive()
    const panel = screen.getByRole('region')
    const mix = () => {
      add('player', [9, 1, 0, 0])
      expect(warning()).not.toBeNull()
    }
    const lastId = () => recorder.getSnapshot().shoe!.rounds.at(-1)!.id

    mix()
    act(() => void recorder.dispatch({ type: 'undo' }))
    expect(warning()).toBeNull()
    expect(panel.textContent).toContain('카드 32장(8판)을 뺀 남은 384장')

    mix()
    act(() => void recorder.dispatch({ type: 'edit', roundId: lastId(), patch: { winner: 'banker' } }))
    expect(warning()).toBeNull()

    mix()
    act(() => void recorder.dispatch({ type: 'remove', roundId: lastId() }))
    expect(warning()).toBeNull()

    mix()
    await act(async () => void (await recorder.startNewShoe()))
    expect(warning()).toBeNull()
    expect(panel.textContent).toContain('기록된 카드가 없어 8덱 이론 확률')
  })

  it.each(['en', 'zh-Hans'] as const)('%s로도 경고와 까닭을 보여 준다', (locale) => {
    const { add, warning } = openLive({ settings: { locale } })
    add('player', [9, 1, 0, 0])
    const { overdrawn, basis } = dictionaries[locale].prediction
    // 경고가 말하는 표의 이름은 화면의 제목과 같아야 찾을 수 있다.
    expect(overdrawn.body).toContain(dictionaries[locale].common.road.beadPlate)
    expect(warning()?.textContent).toBe(overdrawn.title + overdrawn.body)
    expect(screen.getByRole('region').textContent).toContain(basis.overdrawn)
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
    expect((await screen.findByRole('alert')).textContent).toBe('MP4 또는 WebM 영상만 읽을 수 있어요')
    upload(clipFile('video/mp4', 25 * 1024 * 1024 + 1))
    await waitFor(() => expect(screen.getByText('영상이 너무 커요 (최대 25MB)')).toBeTruthy())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('모바일에서 MIME이 비어 있어도 확장자가 맞으면 읽고 디자인 시스템 버튼 클래스를 쓴다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => decisionResponse('accept')))
    open('', true)
    const button = screen.getByRole('button', { name: '영상으로 판 읽기' })
    expect(button.className).toContain('button')
    upload(new File([new Uint8Array(8)], 'mobile-clip.webm', { type: '' }))
    expect(await screen.findByText('영상에서 읽은 판을 기록했어요')).toBeTruthy()
  })

  it('읽기 전용 탭에서는 영상 업로드를 비활성화하고, 읽는 사이 슈가 바뀌면 새 슈에 기록하지 않는다', async () => {
    let finishFetch: ((response: Response) => void) | undefined
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (finishFetch = resolve)))
    vi.stubGlobal('fetch', fetchMock)
    const { fake } = open('B', true)
    upload(clipFile())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await fake.services.recorder.startNewShoe()
    finishFetch?.(decisionResponse('accept'))
    await waitFor(() => expect((screen.getByRole('button', { name: '영상으로 판 읽기' }) as HTMLButtonElement).disabled).toBe(false))
    expect(fake.services.recorder.getSnapshot().shoe?.rounds ?? []).toHaveLength(0)

    fake.device.set({ ...fake.device.getSnapshot(), isWriter: false })
    await waitFor(() => expect((screen.getByRole('button', { name: '영상으로 판 읽기' }) as HTMLButtonElement).disabled).toBe(true))
  })
})
