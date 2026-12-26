// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { RecordingImport } from './RecordingImport.tsx'

const segmenter = vi.hoisted(() => ({
  openRecording: vi.fn(),
  scanRecording: vi.fn(),
  findRoundSpans: vi.fn(),
  extractClip: vi.fn(),
}))
vi.mock('./recordingSegmenter.ts', () => segmenter)

const recognition = (over: Record<string, unknown> = {}) => ({
  cards: [4, 1, 5, 2], winner: 'player', declaredWinner: 'player', playerPair: false, bankerPair: false, newShoe: false,
  minConfidence: 0.995, consistent: true, ...over,
})
const reply = (verdict: string, rec: Record<string, unknown>) =>
  new Response(JSON.stringify({ recognition: rec, verdict }), { status: 200, headers: { 'content-type': 'application/json' } })

let release: ReturnType<typeof vi.fn>
beforeEach(() => {
  release = vi.fn()
  segmenter.openRecording.mockResolvedValue({ video: {}, duration: 60, release })
  segmenter.scanRecording.mockImplementation(async (_r: unknown, _region: unknown, onProgress: (f: number) => void) => {
    onProgress(1)
    return []
  })
  segmenter.findRoundSpans.mockReturnValue([
    { start: 0, end: 15 },
    { start: 20, end: 35 },
    { start: 40, end: 55 },
  ])
  segmenter.extractClip.mockResolvedValue(new Blob([new Uint8Array(4)], { type: 'video/webm' }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open() {
  const fake = fakeServices({ shoes: [shoeOf('')], account: { status: 'signed-in', email: 'a@example.com' } })
  render(
    <ServicesContext value={fake.services}>
      <RecordingImport />
    </ServicesContext>,
  )
  return { user: userEvent.setup(), fake, rounds: () => fake.services.recorder.getSnapshot().shoe?.rounds ?? [] }
}
const upload = (type = 'video/mp4') => fireEvent.change(screen.getByTestId('recording-input'), { target: { files: [new File([new Uint8Array(8)], 'shoe.mp4', { type })] } })

describe('RecordingImport', () => {
  it('판마다 클립을 읽어 목록으로 보여 주고, 고른 판을 순서대로 기록한다', async () => {
    const replies = [
      reply('accept', recognition()),
      reply('ask', recognition({ cards: [1, 3, 2, 4, 6], minConfidence: 0.95 })),
      reply('reject', recognition({ cards: [0, 0, 0, 0], winner: 'tie', declaredWinner: 'tie', minConfidence: 0.5 })),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => replies.shift()!))
    const { user, fake, rounds } = open()
    upload()

    expect(screen.getByText(/카드 패널 영역만 잘라 Google에 보내요/)).toBeTruthy()
    const record = await screen.findByRole('button', { name: '고른 판 1개 기록' })
    expect(segmenter.extractClip).toHaveBeenCalledTimes(3)
    expect(release).toHaveBeenCalled()
    expect(screen.getByText('1개 판은 읽지 못했어요. 빠진 판은 직접 넣어야 로드가 맞아요')).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: '0:00–0:15' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: '0:20–0:35' }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('checkbox', { name: '0:40–0:55' }) as HTMLInputElement).disabled).toBe(true)

    await user.click(screen.getByRole('checkbox', { name: '0:20–0:35' }))
    await user.click(screen.getByRole('button', { name: '고른 판 2개 기록' }))
    expect(record).toBeTruthy()
    expect(rounds().map((round) => [round.cards, round.source])).toEqual([
      [[4, 1, 5, 2], 'auto'],
      [[1, 3, 2, 4, 6], 'confirmed'],
    ])
    expect(screen.getByText('2개 판을 기록했어요')).toBeTruthy()
    // 한 번의 되돌리기로 일괄 기록한 판 전체가 취소된다.
    expect(fake.services.recorder.dispatch({ type: 'undo' })).toBeNull()
    expect(rounds()).toHaveLength(0)
  })

  it('서버에 영상 분석이 없으면 첫 판에서 멈추고 아무것도 기록하지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_CONFIGURED' } }), { status: 503, headers: { 'content-type': 'application/json' } })))
    const { rounds } = open()
    upload()
    expect(await screen.findByText('서버에 영상 분석이 연결되지 않았어요')).toBeTruthy()
    expect(segmenter.extractClip).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: '고른 판 0개 기록' }) as HTMLButtonElement).disabled).toBe(true)
    expect(rounds()).toHaveLength(0)
  })

  it('카드가 보이는 판이 없으면 안내한다', async () => {
    segmenter.findRoundSpans.mockReturnValue([])
    open()
    upload()
    expect(await screen.findByText('녹화에서 카드가 보이는 판을 찾지 못했어요')).toBeTruthy()
  })

  it('열 수 없는 파일과 지원하지 않는 형식을 안내한다', async () => {
    segmenter.openRecording.mockRejectedValue(new Error('bad'))
    open()
    upload()
    expect(await screen.findByText('녹화 파일을 열지 못했어요')).toBeTruthy()
    upload('image/png')
    expect(await screen.findByText('MP4, WebM, MOV 녹화만 읽을 수 있어요')).toBeTruthy()
  })

  it('읽는 중에 멈추면 그때까지 읽은 판만 남긴다', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => reply('accept', recognition())))
    segmenter.extractClip.mockImplementation(async (_r: unknown, _s: unknown, _g: unknown, signal: AbortSignal) => {
      calls += 1
      if (calls === 2) {
        fireEvent.click(await screen.findByRole('button', { name: '멈추기' }))
        expect(signal.aborted).toBe(true)
        throw new DOMException('stop', 'AbortError')
      }
      return new Blob([new Uint8Array(4)], { type: 'video/webm' })
    })
    open()
    upload()
    expect(await screen.findByRole('button', { name: '고른 판 1개 기록' })).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  })

  it('판 나누기(스캔) 단계에서 멈추면 빈 검토 화면에 머물지 않고 처음 상태로 돌아간다', async () => {
    segmenter.scanRecording.mockImplementation(async (_r: unknown, _region: unknown, _onProgress: unknown, signal: AbortSignal) => {
      fireEvent.click(await screen.findByRole('button', { name: '멈추기' }))
      expect(signal.aborted).toBe(true)
      throw new DOMException('stop', 'AbortError')
    })
    open()
    upload()
    expect(await screen.findByRole('button', { name: '녹화 파일로 한 슈 읽기' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /고른 판/ })).toBeNull()
  })

  it('200판 한도를 넘겨 기록에 실패하면 읽은 목록을 날리지 않고 오류를 알린다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply('accept', recognition())))
    const fake = fakeServices({ shoes: [shoeOf('B'.repeat(199))], account: { status: 'signed-in', email: 'a@example.com' } })
    const user = userEvent.setup()
    render(
      <ServicesContext value={fake.services}>
        <RecordingImport />
      </ServicesContext>,
    )
    segmenter.findRoundSpans.mockReturnValue([
      { start: 0, end: 15 },
      { start: 20, end: 35 },
    ])
    upload()
    await user.click(await screen.findByRole('button', { name: '고른 판 2개 기록' }))
    expect((await screen.findByRole('alert')).textContent).toBe('고른 판을 기록하지 못했어요')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(fake.services.recorder.getSnapshot().shoe?.rounds).toHaveLength(199)
  })

  it('로그인 세션이 만료(401)되면 나머지 판을 계속 보내지 않고 멈춘다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), { status: 401, headers: { 'content-type': 'application/json' } })))
    const { fake } = open()
    const refreshSpy = vi.spyOn(fake.services.account, 'refresh')
    upload()
    expect(await screen.findByText('읽지 못했어요')).toBeTruthy()
    expect(segmenter.extractClip).toHaveBeenCalledTimes(1)
    expect(refreshSpy).toHaveBeenCalledTimes(1)
  })
})
