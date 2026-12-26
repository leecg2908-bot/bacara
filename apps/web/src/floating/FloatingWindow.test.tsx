// @vitest-environment jsdom
import { MAX_ROUNDS } from '@scoreboard/core'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices, roundsOf, shoeOf } from '../testing/fakeServices.ts'
import { FloatingContext } from './FloatingContext.ts'
import { FloatingWindow } from './FloatingWindow.tsx'

beforeEach(() => {
  window.history.replaceState(null, '', '/settings')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'vibrate')
})

function show(options: Parameters<typeof fakeServices>[0] = {}) {
  const { screen: capture, ...fake } = fakeServices(options)
  const showApp = vi.fn()
  render(
    <ServicesContext value={fake.services}>
      <FloatingContext value={{ isOpen: true, open: () => {}, close: () => {}, showApp }}>
        <FloatingWindow />
      </FloatingContext>
    </ServicesContext>,
  )
  const { recorder } = fake.services
  const recorded = () => (recorder.getSnapshot().shoe?.rounds ?? []).map((round) => round.winner.charAt(0).toUpperCase()).join('')
  return { ...fake, capture, recorder, recorded, showApp, user: userEvent.setup() }
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const address = () => window.location.pathname + window.location.search
const threeRounds = () => ({ shoes: [shoeOf('BPT')] })

/** 버튼의 이름. 화면에만 보이는 문자(aria-hidden)는 뺀다. */
function nameOf(item: HTMLElement) {
  const copy = item.cloneNode(true) as HTMLElement
  copy.querySelectorAll('[aria-hidden]').forEach((part) => part.remove())
  return item.getAttribute('aria-label') ?? copy.textContent
}

describe('상태', () => {
  it.each([
    ['idle', '수동 입력 중 3판 기록판 열기', '/'],
    ['tracking', '자동 기록 중 3판 기록판 열기', '/'],
    ['lost', '화면 연결이 끊겼어요 3판 기록판 열기', '/'],
    ['hold', '확인이 필요해요 3판 기록판 열기', '/?review=1'],
  ] as const)('%s: 상태와 판 수를 알리고, 누르면 본 창을 앞으로 가져와 처리할 화면을 연다', async (state, name, to) => {
    const { user, showApp } = show({ ...threeRounds(), capture: { state } })
    await user.click(button(name))
    expect(showApp).toHaveBeenCalledOnce()
    expect(address()).toBe(to)
  })

  it.each([
    ['calibrating', '로드 위치를 맞춰 주세요 3판 이어서 맞추기'],
    ['syncing', '읽은 결과가 맞는지 확인해 주세요 3판 이어서 맞추기'],
  ] as const)('%s: 화면 연결을 벗어나면 맞추던 것이 끝나므로 그 화면을 연다', async (state, name) => {
    const { user, showApp } = show({ ...threeRounds(), capture: { state } })
    await user.click(button(name))
    expect(showApp).toHaveBeenCalledOnce()
    expect(address()).toBe('/capture')
  })

  it('이미 그 화면이면 창만 앞으로 가져온다. 뒤로 가기를 여러 번 눌러야 하는 일이 없다', async () => {
    window.history.replaceState(null, '', '/')
    const { user, showApp } = show({ ...threeRounds(), capture: { state: 'tracking' } })
    const before = window.history.length
    await user.click(button(/^자동 기록 중/))
    await user.click(button(/^자동 기록 중/))
    expect(showApp).toHaveBeenCalledTimes(2)
    expect(window.history.length).toBe(before)
  })

  it('확인이 필요할 때만 기록판을 열라고 글자로 보여 준다', () => {
    const { capture } = show({ ...threeRounds(), capture: { state: 'tracking' } })
    const isShown = () => !screen.getByText('기록판 열기').matches('.visually-hidden')
    expect(isShown()).toBe(false)
    act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'hold', holdReason: 'mismatch' }))
    expect(isShown()).toBe(true)
  })

  it('상태가 바뀌면 화면 낭독기에 알린다', () => {
    const { capture } = show({ ...threeRounds(), capture: { state: 'tracking' } })
    expect(screen.getByRole('status').textContent).toBe('자동 기록 중')
    act(() => capture.session.set({ ...capture.session.getSnapshot(), state: 'hold', holdReason: 'mismatch' }))
    expect(screen.getByRole('status').textContent).toBe('확인이 필요해요')
  })

  it('저장하지 못하면 인식 상태 대신 그 사실을 알린다', () => {
    const { device } = show({ ...threeRounds(), capture: { state: 'tracking' } })
    act(() => device.set({ ...device.getSnapshot(), saveState: 'failed' }))
    expect(button('저장 안 됨 3판 기록판 열기')).toBeTruthy()
    expect(screen.queryByText('자동 기록 중')).toBeNull()
  })

  it('저장 실패와 확인 요청이 겹치면 둘 다 보이는 기록판을 연다', async () => {
    const { user } = show({ ...threeRounds(), capture: { state: 'hold' }, device: { saveState: 'failed' } })
    await user.click(button('저장 안 됨 3판 기록판 열기'))
    expect(address()).toBe('/')
  })

  it('다른 탭이 기록 중이면 알린다', () => {
    show({ ...threeRounds(), device: { isWriter: false } })
    expect(button('다른 탭에서 기록하고 있어요 3판 기록판 열기')).toBeTruthy()
  })
})

describe('問路', () => {
  it('두 줄을 누를 수 없는 그림으로 보여 주고 판이 바뀌면 다시 계산한다', () => {
    const { recorder } = show()
    const rows = () => screen.getAllByRole('img', { name: /^다음이/ }).map((row) => row.getAttribute('aria-label'))
    expect(rows()).toEqual(['다음이 뱅커면 대안로 없음, 소로 없음, 갑충로 없음', '다음이 플레이어면 대안로 없음, 소로 없음, 갑충로 없음'])
    // 기록판 명세에 있는 샘플 영상의 12판째
    act(() => void recorder.dispatch({ type: 'append', rounds: roundsOf('BPPPBPPPPPBP') }))
    expect(rows()).toEqual(['다음이 뱅커면 대안로 빨강, 소로 파랑, 갑충로 빨강', '다음이 플레이어면 대안로 파랑, 소로 빨강, 갑충로 파랑'])
    expect(screen.queryByRole('button', { name: /^다음이/ })).toBeNull()
  })
})

describe('최근 결과', () => {
  const beads = () => screen.getByRole('img', { name: /^최근 결과/ })
  const letters = () => [...beads().querySelectorAll('text')].map((letter) => letter.textContent).join('')

  it('최근 6판을 최신이 오른쪽에 오게 놓고 페어도 표시한다', () => {
    show({ shoes: [shoeOf('PPBTBbPpBT')] })
    expect(letters()).toBe('BTBPBT')
    expect(beads().querySelectorAll('[data-pair]')).toHaveLength(2)
    expect(beads().getAttribute('aria-label')).toBe('최근 결과, 마지막이 최신: 뱅커, 타이, 뱅커(뱅커 페어), 플레이어(플레이어 페어), 뱅커, 타이')
  })

  it('새 판이 들어오면 오른쪽에 붙는다', () => {
    const { recorder } = show({ shoes: [shoeOf('BPTBPT')] })
    act(() => void recorder.record({ winner: 'banker', bankerPair: false, playerPair: false }, 'auto'))
    expect(letters()).toBe('PTBPTB')
  })

  it('표시 문자 설정을 따른다', () => {
    show({ shoes: [shoeOf('BPT')], settings: { markStyle: 'hanzi' } })
    expect(letters()).toBe('庄闲和')
  })

  it('기록이 없으면 없다고 알린다', () => {
    show()
    expect(screen.getByText('아직 기록이 없어요')).toBeTruthy()
    expect(screen.queryByRole('img', { name: /^최근 결과/ })).toBeNull()
    expect(button('수동 입력 중 0판 기록판 열기')).toBeTruthy()
  })
})

describe('입력', () => {
  const order = () => within(screen.getByRole('group', { name: '결과 입력' })).getAllByRole('button').map(nameOf)

  it('기록판과 같은 기록에 한 판을 더하고 되돌린다', async () => {
    const { user, recorded } = show({ shoes: [shoeOf('B')], capture: { state: 'tracking' } })
    await user.click(button('플레이어'))
    await user.click(button('타이'))
    expect(recorded()).toBe('BPT')
    expect(button('자동 기록 중 3판 기록판 열기')).toBeTruthy()
    expect(screen.getByText('3판 타이 기록')).toBeTruthy()
    await user.click(button('되돌리기'))
    expect(recorded()).toBe('BP')
    expect(screen.getByText('되돌렸어요. 지금 2판')).toBeTruthy()
  })

  it('Enter를 누르고 있어도 한 번만 누른 것으로 본다', () => {
    show(threeRounds())
    for (const name of ['뱅커', '되돌리기']) {
      expect(fireEvent.keyDown(button(name), { key: 'Enter' }), name).toBe(true)
      expect(fireEvent.keyDown(button(name), { key: 'Enter', repeat: true }), name).toBe(false)
    }
  })

  it('페어 입력은 없고, 왼손 배치를 켜면 되돌리기만 왼쪽으로 간다', () => {
    show()
    expect(order()).toEqual(['플레이어', '타이', '뱅커', '되돌리기'])
    cleanup()
    show({ settings: { leftHanded: true } })
    expect(order()).toEqual(['되돌리기', '플레이어', '타이', '뱅커'])
  })

  it('되돌릴 것이 없으면 되돌리기를 막는다', async () => {
    const { user, recorded } = show()
    const isOff = () => button('되돌리기').getAttribute('aria-disabled') === 'true'
    expect(isOff()).toBe(true)
    await user.click(button('되돌리기'))
    expect(recorded()).toBe('')
    expect(screen.queryByText(/되돌렸어요/)).toBeNull()
    await user.click(button('뱅커'))
    expect(isOff()).toBe(false)
  })

  it('키보드로 마지막 판을 되돌려도 초점이 되돌리기에 남는다', async () => {
    const { user, recorded } = show()
    await user.click(button('뱅커'))
    act(() => button('되돌리기').focus())
    await user.keyboard('{Enter}')
    expect(recorded()).toBe('')
    // disabled가 되면 브라우저가 초점을 거둔다.
    expect(button('되돌리기').disabled).toBe(false)
    expect(document.activeElement).toBe(button('되돌리기'))
  })

  it('진동 설정을 따른다', async () => {
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    const { user, services } = show()
    await user.click(button('뱅커'))
    expect(vibrate).toHaveBeenCalledTimes(1)
    await act(() => services.settings.update({ haptics: false }))
    await user.click(button('뱅커'))
    expect(vibrate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['다른 탭이 기록 중이면', { ...threeRounds(), device: { isWriter: false } }],
    ['불러오는 중이면', { recorder: { status: 'loading', shoe: null } }],
  ] as const)('%s 막는다', (_, options) => {
    show(options as Parameters<typeof fakeServices>[0])
    for (const name of ['플레이어', '타이', '뱅커', '되돌리기']) expect(button(name).disabled, name).toBe(true)
  })

  it('새 슈로 바뀌는 동안에는 버튼을 막지 않아 초점이 남는다', () => {
    show({ ...threeRounds(), recorder: { status: 'loading' } })
    for (const name of ['플레이어', '타이', '뱅커']) expect(button(name).disabled, name).toBe(false)
  })

  it('판 수가 가득 차면 이유를 창 안에 보여 주고, 되돌리거나 새 슈를 시작하면 지운다', async () => {
    const { user, recorder, recorded } = show({ shoes: [shoeOf('B'.repeat(MAX_ROUNDS - 1))] })
    const reason = () => screen.queryByText('한 슈에는 200판까지 기록할 수 있어요. 새 슈를 시작해 주세요.')
    await user.click(button('뱅커'))
    expect(reason()).toBeNull()
    await user.click(button('뱅커'))
    expect(recorded()).toHaveLength(MAX_ROUNDS)
    expect(reason()?.classList.contains('visually-hidden')).toBe(false)
    await user.click(button('되돌리기'))
    expect(reason()).toBeNull()

    await user.click(button('뱅커'))
    await user.click(button('뱅커'))
    expect(reason()).toBeTruthy()
    await act(() => recorder.startNewShoe())
    expect(reason()).toBeNull()
  })
})

it.each([
  [false, '새 슈를 시작했어요'],
  [true, '새 슈를 시작했어요. 앞 슈에 빠진 판이 있을 수 있어요'],
])('자동으로 새 슈를 시작하면 앱을 보지 않아도 알 수 있게 창에도 알린다 (빠진 판 %s)', async (mayMissRounds, note) => {
  const { capture, recorder, user } = show(threeRounds())
  await act(async () => {
    await recorder.startNewShoe()
    capture.announceNewShoe(async () => {}, mayMissRounds)
  })
  expect(screen.getByText(note)).toBeTruthy()
  // 問路를 계산할 수 있게 되면 자리를 돌려준다.
  for (const name of ['뱅커', '플레이어', '뱅커', '플레이어']) await user.click(button(name))
  expect(screen.queryByText(note)).toBeNull()
  expect(screen.getAllByRole('img', { name: /^다음이/ })).toHaveLength(2)

  // 직접 시작한 새 슈에는 앞 슈의 안내가 다시 나오지 않는다.
  await act(() => recorder.startNewShoe())
  expect(screen.queryByText(note)).toBeNull()
})

it.each([
  ['en', 'Needs your check Rounds: 2 Open board', 'Open board', 'Latest results, newest last: Banker, Player (Player pair)', ['Player', 'Tie', 'Banker', 'Undo']],
  ['zh-Hans', '需要您确认 2局 打开记录板', '打开记录板', '最近结果，最后一个为最新：庄, 闲（闲对）', ['闲', '和', '庄', '撤销']],
] as const)('%s로 모두 바뀐다', (locale, status, hint, recent, inputs) => {
  show({ shoes: [shoeOf('BPp')], settings: { locale }, capture: { state: 'hold' } })
  expect(button(status)).toBeTruthy()
  expect(screen.getByText(hint)).toBeTruthy()
  expect(screen.getByRole('img', { name: recent })).toBeTruthy()
  for (const name of inputs) expect(button(name)).toBeTruthy()
})
