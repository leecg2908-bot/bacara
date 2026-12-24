// @vitest-environment jsdom
import { winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider, useToast } from '../../layout/Toast.tsx'
import type { CaptureError } from '../../state/types.ts'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

afterEach(cleanup)

/** 내 기록의 3판은 뱅커인데 화면에서는 플레이어로 읽힌 상태에서 확인 요청을 연다. */
function open(capture: Partial<FakeSession> = {}, options: Parameters<typeof fakeServices>[0] = {}, address = '/?review=1', beside: ReactNode = null) {
  window.history.replaceState(null, '', address)
  const { screen: shared, ...fake } = fakeServices({
    shoes: [shoeOf('BPBBPB')],
    capture: { state: 'hold', holdReason: 'mismatch', candidates: [winnersOf('BPPBPB')], ...capture },
    ...options,
  })
  const resolveHold = vi.spyOn(fake.services.capture, 'resolveHold')
  render(
    <StrictMode>
      <ServicesContext value={fake.services}>
        <ToastProvider>
          <ScoreboardScreen />
          {beside}
        </ToastProvider>
      </ServicesContext>
    </StrictMode>,
  )
  const change = (value: Partial<FakeSession>) => act(() => shared.session.set({ ...shared.session.getSnapshot(), ...value }))
  return { ...fake, session: shared.session, resolveHold, change, user: userEvent.setup() }
}
const panel = () => within(screen.getByRole('dialog', { name: '확인이 필요해요' }))
const button = (name: string) => panel().queryByRole<HTMLButtonElement>('button', { name })
const buttons = () => panel().getAllByRole('button').map((item) => item.getAttribute('aria-label') ?? item.textContent)
const isClosed = () => screen.queryByRole('dialog', { name: '확인이 필요해요' }) === null
const differences = () => panel().queryAllByRole('listitem').map((item) => item.textContent)
/** 눈으로 보는 구슬 줄. 목록이 같은 내용을 읽어 주므로 화면 낭독기에는 숨긴다. */
const strips = () => panel().queryAllByRole('img', { hidden: true })
const address = () => window.location.pathname + window.location.search

describe('여닫기', () => {
  it('확인하기를 눌렀을 때만 연다', async () => {
    const { user } = open({}, {}, '/')
    expect(isClosed()).toBe(true)
    await user.click(screen.getByRole('button', { name: '확인하기' }))
    expect(isClosed()).toBe(false)
  })

  it('닫아도 확인 요청은 그대로 남는다', async () => {
    const { user, session } = open()
    await user.click(button('닫기')!)
    expect(isClosed()).toBe(true)
    expect(address()).toBe('/')
    expect(session.getSnapshot().state).toBe('hold')
    expect(screen.getByRole('button', { name: '확인하기' })).toBeTruthy()
  })

  it.each(['idle', 'tracking', 'lost'] as const)('확인할 것이 없으면(%s) 조용히 주소만 지운다', (state) => {
    open({ state })
    expect(isClosed()).toBe(true)
    expect(address()).toBe('/')
    expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
  })

  it('보는 사이에 저절로 풀리면 닫고 한 번 알린다', async () => {
    const { change } = open()
    change({ state: 'tracking', holdReason: undefined, candidates: [] })
    expect(isClosed()).toBe(true)
    expect(address()).toBe('/')
    expect(screen.getAllByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toHaveLength(1)
    // 이 창을 연 버튼도 사라졌으므로 초점을 본문으로 옮긴다.
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('저절로 풀려도 방금 삭제한 슈를 되돌릴 시간을 뺏지 않는다', () => {
    const onExpire = vi.fn()
    function DeleteShoe() {
      const toast = useToast()
      return <button onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo: () => {}, onExpire })}>삭제</button>
    }
    const { change } = open({}, {}, '/?review=1', <DeleteShoe />)
    act(() => screen.getByText('삭제').click())
    change({ state: 'tracking', holdReason: undefined, candidates: [] })
    expect(isClosed()).toBe(true)
    expect(screen.getByText('슈를 삭제했어요')).toBeTruthy()
    expect(onExpire).not.toHaveBeenCalled()
  })

  it('보는 사이에 연결이 끊기면 닫고, 이어 간다고 하지 않는다', () => {
    const { change } = open()
    change({ state: 'lost', holdReason: undefined, lostReason: 'user' })
    expect(isClosed()).toBe(true)
    expect(address()).toBe('/')
    expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
  })
})

describe('화면과 내 기록 비교', () => {
  it('다른 판과 앞뒤 한 판을 나란히 놓고 다른 판만 강조한다', () => {
    open()
    expect(panel().getByText('화면과 내 기록이 달라서 자동 기록을 멈췄어요.')).toBeTruthy()
    expect(panel().getByText('다른 판 1개')).toBeTruthy()
    expect(differences()).toEqual(['3판: 화면 플레이어, 내 기록 뱅커'])
    expect(strips().map((strip) => strip.getAttribute('aria-label'))).toEqual([
      '2판 플레이어, 3판 플레이어, 4판 뱅커',
      '2판 플레이어, 3판 뱅커, 4판 뱅커',
    ])
    for (const strip of strips()) expect([...strip.children].map((bead) => bead.hasAttribute('data-differs'))).toEqual([false, true, false])
  })

  it('한쪽에만 있는 판은 없음으로 알린다', () => {
    open({ holdReason: 'gap-too-large', candidates: [winnersOf('BPBBPBPT')] })
    expect(differences()).toEqual(['7판: 화면 플레이어, 내 기록 없음', '8판: 화면 타이, 내 기록 없음'])
  })

  it('떨어진 곳이 넷을 넘으면 넷만 보여 주고 나머지는 수로 알린다', () => {
    const [onScreen, mine] = ['BBPBBBPBBBPBBBPBBBPBBBP', 'B'.repeat(23)]
    open({ candidates: [winnersOf(onScreen)] }, { shoes: [shoeOf(mine)] })
    expect(panel().getByText('다른 판 6개')).toBeTruthy()
    expect(differences().map((text) => text?.split(':')[0])).toEqual(['3판', '7판', '11판', '15판'])
    expect(strips()).toHaveLength(8)
    expect(panel().getByText('외 2개')).toBeTruthy()
  })

  it('길게 이어져 다르면 같은 판이 위아래로 맞게 줄을 나눈다', () => {
    open({ holdReason: 'gap-too-large', candidates: [winnersOf('BPBBPBPPBBPPBBPPB')] })
    const labels = strips().map((strip) => strip.getAttribute('aria-label')?.match(/\d+(?=판)/g))
    expect(labels).toEqual([
      ['6', '7', '8', '9', '10', '11'],
      ['6', '7', '8', '9', '10', '11'],
      ['12', '13', '14', '15', '16', '17'],
      ['12', '13', '14', '15', '16', '17'],
    ])
    expect(differences()).toHaveLength(11)
  })

  it('화면의 순서를 정하지 못했으면 비교하지 않고 고치기도 권하지 않는다', () => {
    open({ candidates: [], diff: [] })
    expect(strips()).toEqual([])
    expect(panel().queryByText(/다른 판/)).toBeNull()
    expect(buttons()).toEqual(['닫기', '직접 고치기', '새 슈 시작', '내 기록 유지'])
  })
})

describe('순서 후보가 여럿일 때', () => {
  const [A, B] = ['BPTTPT', 'BPTPTT']
  const ambiguous: Partial<FakeSession> = { holdReason: 'ambiguous', candidates: [winnersOf(A), winnersOf(B)] }
  const mine = { shoes: [shoeOf('BPT')] }
  const option = (name: RegExp) => panel().getByRole<HTMLInputElement>('radio', { name })

  it('고르기 전에는 비교를 보이지 않고 화면대로 고칠 수 없다', () => {
    open(ambiguous, mine)
    expect(option(/^순서 1/).checked || option(/^순서 2/).checked).toBe(false)
    expect(differences()).toEqual([])
    expect(button('화면대로 고치기')?.disabled).toBe(true)
    expect(panel().getByText('맞는 순서를 먼저 골라 주세요.')).toBeTruthy()
  })

  it('고른 순서와 비교하고 그 순서로 고친다', async () => {
    const { user, resolveHold } = open(ambiguous, mine)
    await user.click(option(/^순서 2/))
    expect(differences()).toEqual(['4판: 화면 플레이어, 내 기록 없음', '5판: 화면 타이, 내 기록 없음', '6판: 화면 타이, 내 기록 없음'])
    expect(panel().queryByText('맞는 순서를 먼저 골라 주세요.')).toBeNull()
    await user.click(button('화면대로 고치기')!)
    expect(resolveHold).toHaveBeenCalledWith({ type: 'use-screen', winners: winnersOf(B) })
    expect(isClosed()).toBe(true)
  })

  it('고른 순서는 내용이 같은 동안만 유지한다', async () => {
    const { user, change } = open(ambiguous, mine)
    await user.click(option(/^순서 2/))
    // 화면을 다시 읽으면 새 배열이 오고 순서가 바뀔 수도 있다.
    change({ candidates: [winnersOf(A), winnersOf(B)] })
    expect(option(/^순서 2/).checked).toBe(true)
    change({ candidates: [winnersOf(B), winnersOf(A)] })
    expect(option(/^순서 1/).checked).toBe(true)
    change({ candidates: [winnersOf(`${A}P`), winnersOf(`${B}P`)] })
    expect(option(/^순서 1/).checked || option(/^순서 2/).checked).toBe(false)
    expect(button('화면대로 고치기')?.disabled).toBe(true)
  })

  it('고르지 않고 새 슈를 시작하면 판을 옮기지 않는다', async () => {
    const { user, resolveHold } = open(ambiguous, mine)
    await user.click(button('새 슈 시작')!)
    expect(resolveHold).toHaveBeenCalledWith({ type: 'new-shoe', winners: [] })
  })
})

describe('선택', () => {
  it('내 기록을 유지하면 닫고 알린다', async () => {
    const { user, resolveHold, currentShoes } = open()
    await user.click(button('내 기록 유지')!)
    expect(resolveHold).toHaveBeenCalledWith({ type: 'keep-mine' })
    expect(isClosed()).toBe(true)
    expect(currentShoes()[0]?.rounds).toHaveLength(6)
    expect(screen.getByText('내 기록을 유지했어요. 화면과 계속 다르면 다시 알려 드려요')).toBeTruthy()
    expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('화면대로 고치면 닫고 알린다', async () => {
    const { user, resolveHold } = open()
    await user.click(button('화면대로 고치기')!)
    expect(resolveHold).toHaveBeenCalledWith({ type: 'use-screen', winners: winnersOf('BPPBPB') })
    expect(isClosed()).toBe(true)
    expect(screen.getByText('화면대로 고쳤어요')).toBeTruthy()
    expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
  })

  it('새 슈를 시작하면 화면의 판을 옮긴다', async () => {
    const { user, resolveHold } = open({ candidates: [winnersOf('PPB')] })
    await user.click(button('새 슈 시작')!)
    expect(resolveHold).toHaveBeenCalledWith({ type: 'new-shoe', winners: winnersOf('PPB') })
    expect(isClosed()).toBe(true)
  })

  it('새 슈일 수 있으면 언제 새 슈를 시작하는지 알려 준다', () => {
    const hint = () => panel().queryByText('테이블에서 새 슈가 시작됐으면 새 슈 시작을 눌러 주세요.')
    const { change } = open()
    expect(hint()).toBeNull()
    change({ holdReason: 'gap-too-large', candidates: [winnersOf('PPBPPBPPBP')] })
    expect(hint()).toBeTruthy()
    // 빈 화면을 놓치고 새 슈의 첫 판들을 보면 화면의 판이 내 기록보다 적다.
    change({ holdReason: 'mismatch', candidates: [winnersOf('PP')] })
    expect(hint()).toBeTruthy()
    // 먼저 입력한 새 슈의 판을 두고 넘기면 앞 슈에 남는다.
    change({ isLastTyped: true })
    expect(button('새 슈 시작')!.getAttribute('aria-describedby')).toBe(panel().getByText(/되돌리기부터 눌러 주세요/).id)
  })

  it('화면이 비어 있으면 베낄 판이 없으므로 기록을 모두 지우는 화면대로 고치기는 주지 않는다', () => {
    open({ candidates: [[]] })
    expect(buttons()).toEqual(['닫기', '직접 고치기', '새 슈 시작', '내 기록 유지'])
    expect(panel().getByText('테이블에서 새 슈가 시작됐으면 새 슈 시작을 눌러 주세요.')).toBeTruthy()
  })

  it('직접 고치기는 처음으로 다른 판을 연다. 확인 요청은 그대로 남는다', async () => {
    const { user, resolveHold, session } = open()
    await user.click(button('직접 고치기')!)
    expect(isClosed()).toBe(true)
    expect(address()).toBe('/')
    expect(screen.getByRole('dialog', { name: '3판 고치기' })).toBeTruthy()
    expect(resolveHold).not.toHaveBeenCalled()
    expect(session.getSnapshot().state).toBe('hold')
  })

  it.each([
    ['기록에 없는 판만 다르면', ['BPBBPBPPPP']],
    ['화면의 순서를 모르면', []],
  ])('직접 고치기는 %s 마지막 판을 연다', async (_, codes) => {
    const { user } = open({ holdReason: 'gap-too-large', candidates: codes.map(winnersOf) })
    await user.click(button('직접 고치기')!)
    expect(screen.getByRole('dialog', { name: '6판 고치기' })).toBeTruthy()
  })

  it('기록이 비어 있으면 고칠 판도 닫을 슈도 없으므로 두 버튼을 숨긴다', () => {
    open({ holdReason: 'gap-too-large', candidates: [winnersOf('BPPB')] }, { shoes: [] })
    expect(buttons()).toEqual(['닫기', '내 기록 유지', '화면대로 고치기'])
    expect(panel().queryByText(/새 슈 시작을 눌러/)).toBeNull()
  })

  it('내 기록을 유지했는데 또 다르면 위치를 다시 맞추라고 권한다', async () => {
    const { user, session } = open({ shouldRealign: true })
    expect(panel().getByText('내 기록을 유지했는데도 계속 달라요. 로드 위치가 맞는지 다시 봐 주세요.')).toBeTruthy()
    await user.click(button('위치 다시 맞추기')!)
    expect(session.getSnapshot().state).toBe('calibrating')
    expect(address()).toBe('/capture')
  })

  it('화면을 읽지 못하면 비교하지 않고 위치만 다시 맞출 수 있다', async () => {
    const { user, session } = open({ holdReason: 'low-confidence' })
    expect(panel().getByText(/라이브 창이 가려지거나 작아지지 않았는지/)).toBeTruthy()
    expect(strips()).toEqual([])
    expect(buttons()).toEqual(['닫기', '위치 다시 맞추기'])
    await user.click(button('위치 다시 맞추기')!)
    expect(session.getSnapshot().state).toBe('calibrating')
    expect(address()).toBe('/capture')
  })

  it('안드로이드에서는 라이브 창 대신 라이브 앱을 보라고 한다', () => {
    open({ holdReason: 'low-confidence' }, { android: {} })
    expect(panel().getByText(/라이브 앱에 로드 판이 보이는지/)).toBeTruthy()
  })
})

describe('반영하지 못했을 때', () => {
  it('닫지 않고 이유를 알린다. 다시 누르면 이유를 지운다', async () => {
    const { user, resolveHold } = open()
    resolveHold.mockResolvedValueOnce({ reason: 'round-limit-exceeded', limit: 200 })
    await user.click(button('화면대로 고치기')!)
    expect(panel().getByRole('alert').textContent).toBe('한 슈에는 200판까지 기록할 수 있어요. 새 슈를 시작해 주세요.')
    expect(screen.queryByText('화면대로 고쳤어요')).toBeNull()
    await user.click(button('내 기록 유지')!)
    expect(isClosed()).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('저장하는 동안에는 다시 누르거나 닫을 수 없고, 비교하던 내용도 그대로다', async () => {
    const { user, resolveHold, services } = open()
    let finish: (failure: CaptureError | null) => void = () => {}
    resolveHold.mockImplementationOnce(async () => {
      // 화면의 판을 옮기기 전에 빈 새 슈가 먼저 생긴다.
      await services.recorder.startNewShoe()
      return new Promise((resolve) => (finish = resolve))
    })
    await user.click(button('새 슈 시작')!)
    expect(services.recorder.getSnapshot().shoe?.rounds).toEqual([])
    expect(differences()).toEqual(['3판: 화면 플레이어, 내 기록 뱅커'])
    expect(buttons()).toEqual(['직접 고치기', '새 슈 시작', '내 기록 유지', '화면대로 고치기'])
    expect(panel().getAllByRole<HTMLButtonElement>('button').every((item) => item.disabled)).toBe(true)
    await user.keyboard('{Escape}')
    expect(isClosed()).toBe(false)
    await act(async () => finish({ reason: 'save-failed' }))
    expect(panel().getByRole('alert').textContent).toBe('저장하지 못해서 새 슈로 바꾸지 않았어요. 다시 시도해 주세요.')
    expect(button('내 기록 유지')?.disabled).toBe(false)
  })

  it('실패한 뒤에 저절로 풀리면 이어 간다고 알린다', async () => {
    const { user, resolveHold, change } = open()
    resolveHold.mockResolvedValueOnce({ reason: 'save-failed' })
    await user.click(button('새 슈 시작')!)
    change({ state: 'tracking', holdReason: undefined, candidates: [] })
    expect(screen.getByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeTruthy()
  })
})

it('영어와 중국어로도 보여 준다', () => {
  const { settings } = open({}, { settings: { locale: 'en' } })
  const english = within(screen.getByRole('dialog', { name: 'Needs your check' }))
  expect(english.getByRole('listitem').textContent).toBe('Round 3: screen Player, your record Banker')
  expect(english.getAllByRole('button').map((item) => item.getAttribute('aria-label') ?? item.textContent)).toEqual([
    'Close', 'Edit by hand', 'Start new shoe', 'Keep my record', 'Use the screen',
  ])
  act(() => settings.set({ ...settings.getSnapshot(), locale: 'zh-Hans' }))
  const chinese = within(screen.getByRole('dialog', { name: '需要您确认' }))
  expect(chinese.getByRole('listitem').textContent).toBe('第3局：画面闲，我的记录庄')
  expect(chinese.getByRole('button', { name: '按画面修改' })).toBeTruthy()
})
