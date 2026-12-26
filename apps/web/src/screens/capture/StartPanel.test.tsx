// @vitest-environment jsdom
import { SCREEN_PROFILES, planTies } from '@scoreboard/vision'
import type { CaptureSession } from '@scoreboard/vision'
import { winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { PROFILE_ID, boardOf } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import type { CaptureError } from '../../state/types.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Session = CaptureSession<MediaStream>
type Options = Parameters<typeof fakeServices>[0]

/** 화면에서 codes[0]을 읽은 상태. 여럿이면 순서 후보다. */
const read = (codes: string[], relation: Session['relation'] = 'continues'): Partial<Session> => ({
  state: 'syncing',
  profileId: PROFILE_ID,
  board: boardOf(codes[0] ?? ''),
  candidates: codes.map(winnersOf),
  relation,
})

function open(capture: Partial<Session>, mine = '', options: Options = {}) {
  const fake = fakeServices({ shoes: mine ? [shoeOf(mine)] : [], capture, ...options })
  const confirm = vi.spyOn(fake.services.capture, 'confirmBoard')
  const { unmount } = render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <CaptureScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  const set = (values: Partial<Session>) => act(() => fake.screen.session.set({ ...fake.screen.session.getSnapshot(), ...values }))
  return { ...fake, confirm, set, unmount, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const describedBy = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ')

describe('지금 슈와 이어질 때', () => {
  it.each([
    ['', 'BPPB', '비어 있는 지금 슈에 옮기고'],
    ['BPP', 'BPPBT', '지금 슈의 3판에 이어서 2판을 더하고'],
    ['BPP', 'BPP', '지금 슈와 같아요'],
    ['BPPBT', 'BPP', '지금 슈가 화면보다 2판 앞서 있어요'],
  ])('내 기록 "%s", 화면 "%s": 무엇이 바뀌는지 알리고 시작한다', async (mine, shown, message) => {
    const { user, confirm } = open(read([shown]), mine)
    const { counts } = boardOf(shown)
    expect(screen.getByText(`화면에서 ${shown.length}판을 읽었어요`)).toBeTruthy()
    expect(screen.getByText(`뱅커 ${counts!.banker} · 플레이어 ${counts!.player} · 타이 ${counts!.tie}`)).toBeTruthy()
    expect(screen.getByText(new RegExp(message))).toBeTruthy()
    expect(screen.queryByRole('button', { name: '새 슈로 시작' })).toBeNull()

    await user.click(button('자동 기록 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf(shown), 'continue')
    expect(await screen.findByText('자동 기록을 시작했어요')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
  })
})

describe('지금 슈와 다를 때', () => {
  it('저장에 실패해 다시 누를 수 있게 되면 누른 버튼에 초점을 돌려준다', async () => {
    const { user, services } = open(read(['BPPB'], 'differs'), 'PPP')
    let fail: (failure: CaptureError) => void = () => {}
    services.capture.confirmBoard = () => new Promise((resolve) => (fail = resolve))
    await user.click(button('새 슈로 시작'))
    // 브라우저는 막힌 버튼에서 초점을 뺀다. jsdom은 그대로 두므로 직접 뺀다.
    button('새 슈로 시작').blur()
    await act(async () => fail({ reason: 'save-failed' }))
    await waitFor(() => expect(document.activeElement).toBe(button('새 슈로 시작')))
  })

  it('새 슈로 시작할지 지금 슈를 바꿀지 설명과 함께 고르게 한다', () => {
    const { confirm } = open(read(['BPPB'], 'differs'), 'PPP')
    expect(screen.getByText('지금 슈의 3판과 화면이 달라요. 어떻게 할지 골라 주세요.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '자동 기록 시작' })).toBeNull()
    expect(describedBy(button('새 슈로 시작'))).toContain('지금 슈를 저장하고 닫은 뒤')
    expect(describedBy(button('지금 슈를 화면대로 바꾸기'))).toContain('되돌리기로 취소할 수 있어요')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('새 슈로 시작하면 기록판으로 간다. 알림은 앱 공통 알림이 띄운다', async () => {
    const { user, confirm } = open(read(['BPPB'], 'differs'), 'PPP')
    await user.click(button('새 슈로 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf('BPPB'), 'new-shoe')
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(document.querySelector('.toast')).toBeNull()
  })

  it('지금 슈를 바꾸면 알림에서 되돌릴 수 있다', async () => {
    const { user, confirm, services } = open(read(['BPPB'], 'differs'), 'PPP')
    const dispatch = vi.spyOn(services.recorder, 'dispatch')
    await user.click(button('지금 슈를 화면대로 바꾸기'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf('BPPB'), 'replace')
    expect(await screen.findByText('지금 슈를 화면대로 바꾸고 자동 기록을 시작했어요')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
    await user.click(button('되돌리기'))
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'undo' })
  })
})

describe('순서 후보가 둘 이상일 때', () => {
  const options = () => within(screen.getByRole('group', { name: '맞는 순서를 골라 주세요' })).getAllByRole('radio') as HTMLInputElement[]

  it('고르기 전에는 시작할 수 없고 이유를 버튼에 잇는다', async () => {
    const { user, confirm } = open(read(['BPTB', 'BTPB']))
    expect(options().map((option) => option.checked)).toEqual([false, false])
    expect(button('자동 기록 시작').disabled).toBe(true)
    expect(describedBy(button('자동 기록 시작'))).toContain('맞는 순서를 먼저 골라 주세요.')
    await user.click(button('자동 기록 시작'))
    expect(confirm).not.toHaveBeenCalled()

    await user.click(options()[1]!)
    expect(button('자동 기록 시작').disabled).toBe(false)
    expect(screen.queryByText('맞는 순서를 먼저 골라 주세요.')).toBeNull()
    await user.click(button('자동 기록 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf('BTPB'), 'continue')
  })

  it('지금 슈와 다르면 두 버튼 모두 고른 뒤에 쓸 수 있다', async () => {
    const { user, confirm } = open(read(['BPTB', 'BTPB'], 'differs'), 'PPP')
    for (const name of ['새 슈로 시작', '지금 슈를 화면대로 바꾸기']) {
      expect(button(name).disabled).toBe(true)
      expect(describedBy(button(name))).toContain('맞는 순서를 먼저 골라 주세요.')
    }
    await user.click(options()[0]!)
    await user.click(button('지금 슈를 화면대로 바꾸기'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf('BPTB'), 'replace')
  })

  it('같은 후보가 새로 와도 고른 것을 지키고, 후보가 바뀌면 다시 고르게 한다', async () => {
    const { user, set } = open(read(['BPTB', 'BTPB']))
    await user.click(options()[1]!)
    // 자동 인식은 0.5초마다 내용이 같은 새 배열을 준다.
    set(read(['BPTB', 'BTPB']))
    expect(options().map((option) => option.checked)).toEqual([false, true])
    set(read(['BPTBB', 'BTPBB']))
    expect(options().map((option) => option.checked)).toEqual([false, false])
    expect(button('자동 기록 시작').disabled).toBe(true)
    // 앞의 후보로 돌아와도 예전에 고른 것을 되살리지 않는다.
    set(read(['BPTB', 'BTPB']))
    expect(options().map((option) => option.checked)).toEqual([false, false])
  })

  it('후보가 하나로 정해지면 고르지 않아도 된다', async () => {
    const { set, user, confirm } = open(read(['BPTB', 'BTPB']))
    set(read(['BTPB']))
    expect(screen.queryByRole('group', { name: '맞는 순서를 골라 주세요' })).toBeNull()
    await user.click(button('자동 기록 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf('BTPB'), 'continue')
  })
})

describe('타이의 자리가 너무 여러 가지일 때', () => {
  const TIES = 'BTTPTTTBTPTB'
  const readTies = (code: string): Partial<Session> => ({ ...read([code]), candidates: [], relation: undefined, problem: 'too-many-ties', tiePlan: planTies(boardOf(code), SCREEN_PROFILES[0]!)! })
  const more = (place: string) => button(`${place}: 타이 늘리기`)
  const less = (place: string) => button(`${place}: 타이 줄이기`)
  const times = () => screen.getAllByRole('status').filter((element) => element.tagName === 'OUTPUT').map((element) => element.textContent)
  const isOff = (element: Element) => element.getAttribute('aria-disabled') === 'true'
  const FIRST = '1열 1행 뱅커 다음'
  const SECOND = '2열 1행 플레이어 다음'

  it('자리마다 나온 횟수를 모두 정하면 그 순서로 시작한다', async () => {
    const { user, confirm } = open(readTies(TIES))
    expect(screen.getByText('화면에서 12판을 읽었어요')).toBeTruthy()
    expect(screen.queryByText(/다음 슈부터 연결해 주세요\.$/)?.closest('.alert') ?? null).toBeNull()
    // 표시가 있는 칸에는 적어도 한 번 나왔다. 첫 칸은 첫 결과의 앞인지 다음인지 몰라 비워 둔다.
    expect(times()).toEqual(['0번', '0번', '1번', '1번', '1번'])
    expect(screen.getByText('자리를 정할 타이가 4번 남았어요.')).toBeTruthy()
    expect(button('자동 기록 시작').disabled).toBe(true)
    expect(describedBy(button('자동 기록 시작'))).toContain('타이의 자리를 모두 정하면')

    for (const place of [FIRST, FIRST, SECOND, SECOND]) await user.click(more(place))
    expect(screen.getByText('타이의 자리를 모두 정했어요.')).toBeTruthy()
    await user.click(button('자동 기록 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf(TIES), 'continue')
  })

  it('확실한 횟수보다 줄이거나 집계보다 늘릴 수 없고, 첫 칸의 몫은 남겨 둔다', async () => {
    const { user } = open(readTies(TIES))
    expect(isOff(less(SECOND))).toBe(true)
    await user.click(less(SECOND))
    expect(times()[2]).toBe('1번')
    for (let count = 0; count < 5; count += 1) await user.click(more(SECOND))
    expect(times()).toEqual(['0번', '0번', '4번', '1번', '1번'])
    expect(isOff(more(SECOND))).toBe(true)
    expect(screen.getByText('첫 칸의 타이가 첫 결과의 앞인지 다음인지 정해 주세요.')).toBeTruthy()
    await user.click(more('첫 결과보다 앞'))
    // 막힌 버튼에도 초점이 남아 키보드로 이어서 고칠 수 있다.
    expect(document.activeElement).toBe(more('첫 결과보다 앞'))
    expect(button('자동 기록 시작').disabled).toBe(false)
    await user.click(less('첫 결과보다 앞'))
    expect(button('자동 기록 시작').disabled).toBe(true)
  })

  it('정하는 사이에 새 판이 나와도 정한 자리는 남고, 다른 슈로 바뀌면 처음부터 정한다', async () => {
    const { user, set, confirm } = open(readTies(TIES))
    for (const place of [FIRST, FIRST, SECOND]) await user.click(more(place))
    set(readTies(`${TIES}P`))
    expect(times()).toEqual(['0번', '2번', '2번', '1번', '1번'])
    set(readTies('PTTPTTTBTPTB'))
    expect(times()).toEqual(['0번', '0번', '1번', '1번', '1번'])
    // 잠깐 다른 화면이 보였다가 돌아오면 정해 둔 자리가 그대로 남아 있다.
    set(readTies(`${TIES}P`))
    expect(times()).toEqual(['0번', '2번', '2번', '1번', '1번'])
    await user.click(more(SECOND))
    await user.click(button('자동 기록 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf(`${TIES}P`), 'continue')
  })

  it('로드 판이 작아서 늘어난 자리를 물을 때는 라이브 창을 키우라고 알린다', () => {
    const board = boardOf(TIES)
    const region = { x: 0.25, y: 0.7, width: 0.4, height: 0.2 }
    // 작은 화면에서는 타이가 보이지 않는 뱅커 칸도 모두 타이가 사라진 칸일 수 있다.
    const faded = { ...board, cells: board.cells.map((cell) => (cell.winner === 'banker' && !cell.tieMark ? { ...cell, faintTie: true } : cell)) }
    const isTold = () => screen.queryByText(/라이브 창을 키우면/) !== null
    const small = { region, sourceSize: { width: 768, height: 432 } }
    const { set } = open({ ...readTies(`${TIES}PB`), ...small })
    // 연속 타이라서 묻는 것은 창을 키워도 같다.
    expect(isTold()).toBe(false)
    const tiePlan = planTies(faded, SCREEN_PROFILES[0]!)!
    expect(tiePlan.spots.some((spot) => spot.isFaint)).toBe(true)
    set({ board: faded, tiePlan })
    expect(isTold()).toBe(true)
    set({ sourceSize: { width: 1600, height: 900 } })
    expect(isTold()).toBe(false)
  })

  it('지금 슈와 다르면 다 정하기 전에도 다르다고 알린다', async () => {
    const { user, confirm } = open(readTies(TIES), 'PPP')
    expect(screen.getByText('지금 슈의 3판과 화면이 달라요. 어떻게 할지 골라 주세요.')).toBeTruthy()
    expect(button('새 슈로 시작').disabled).toBe(true)
    for (const place of [FIRST, FIRST, SECOND, SECOND]) await user.click(more(place))
    await user.click(button('새 슈로 시작'))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(winnersOf(TIES), 'new-shoe')
  })
})

describe('시작할 수 없을 때', () => {
  it.each([
    ['unreadable', '집계를 읽지 못했어요'],
    ['too-small', '라이브 창을 키우거나'],
    ['scrolled', '왼쪽 열이 이미 밀려나서'],
    ['too-many-ties', '타이가 나온 자리를 정할 수 없어요'],
    ['no-match', '읽은 결과가 서로 맞지 않아요'],
  ] as const)('%s: 이유만 보여 주고 시작 버튼이 없다', (problem, message) => {
    open({ ...read([]), relation: undefined, problem })
    expect(screen.getByText(new RegExp(message))).toBeTruthy()
    expect(screen.queryByText(/판을 읽었어요/)).toBeNull()
    for (const name of ['자동 기록 시작', '새 슈로 시작', '지금 슈를 화면대로 바꾸기']) expect(screen.queryByRole('button', { name })).toBeNull()
  })

  it('아직 읽은 것이 없으면 시작 버튼을 보여 주지 않는다', () => {
    open({ state: 'syncing', profileId: PROFILE_ID })
    expect(screen.getByRole('heading', { name: '읽은 결과를 확인해 주세요' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '자동 기록 시작' })).toBeNull()
  })

  it.each<[string, Options]>([
    ['기록 권한이 없으면', { device: { isWriter: false } }],
    ['기록을 불러오는 중이면', { recorder: { status: 'loading' } }],
  ])('%s 누를 수 없다', (_, options) => {
    open(read(['BPPB']), '', options)
    expect(button('자동 기록 시작').disabled).toBe(true)
  })

  it('처리하는 동안에는 다시 누를 수 없고, 실패하면 남아서 이유를 알린다', async () => {
    const { user, confirm, currentShoes } = open(read(['BPPB'], 'differs'), 'PPP')
    let finish: (error: CaptureError) => void = () => {}
    confirm.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await user.click(button('새 슈로 시작'))
    expect(button('새 슈로 시작').disabled).toBe(true)
    expect(button('지금 슈를 화면대로 바꾸기').disabled).toBe(true)

    finish({ reason: 'save-failed' })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('저장하지 못해서 새 슈로 바꾸지 않았어요')
    // 버튼 아래에 두면 좁은 창에서는 화면 밖에 나와 보이지 않는다.
    expect(alert.nextElementSibling?.contains(button('새 슈로 시작'))).toBe(true)
    expect(window.location.pathname).toBe('/capture')
    expect(currentShoes()[0]?.rounds).toHaveLength(3)
    expect(button('새 슈로 시작').disabled).toBe(false)

    await user.click(button('새 슈로 시작'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('처리하는 사이에 화면을 벗어나면 이동하거나 알리지 않는다', async () => {
    const { user, confirm, unmount } = open(read(['BPPB']))
    let finish: (error: CaptureError | null) => void = () => {}
    confirm.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await user.click(button('자동 기록 시작'))
    unmount()
    window.history.replaceState(null, '', '/shoes')
    finish(null)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
    expect(window.location.pathname).toBe('/shoes')
  })
})
