// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { BoardCell, BoardSnapshot } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext, useCapture } from '../../app/ServicesContext.ts'
import { PROFILE_ID, boardOf, createFakeScreen } from '../../capture/testing/fakeScreen.ts'
import { createServices } from '../../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from '../../state/testing/fakes.ts'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { BoardReview } from './BoardReview.tsx'
import { RegionEditor } from './RegionEditor.tsx'

const profile = SCREEN_PROFILES[0]!
afterEach(cleanup)

type Patch = Partial<BoardCell>
/** 오류 없이 읽은 판에서 '열:행'(1부터)의 칸만 바꾼다. */
const readOf = (code: string, patches: Record<string, Patch> = {}): BoardSnapshot => {
  const board = look(winnersOf(code), profile)
  const cells = board.cells.map((cell) => ({ ...cell, ...patches[`${cell.col + 1}:${cell.row + 1}`] }))
  return { ...board, cells, minConfidence: Math.min(1, ...cells.map((cell) => cell.confidence)) }
}

function show(board: BoardSnapshot | undefined, { settings = {}, ...capture }: Partial<FakeSession> & { settings?: object } = {}) {
  const fake = fakeServices({
    settings,
    capture: {
      state: 'syncing', profileId: profile.id, preview: {} as MediaStream, sourceSize: { width: 1280, height: 720 }, region: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, board, ...capture,
    },
  })
  const correctCell = vi.spyOn(fake.services.capture, 'correctCell')
  render(
    <ServicesContext value={fake.services}>
      <BoardReview />
    </ServicesContext>,
  )
  return {
    ...fake,
    correctCell,
    user: userEvent.setup(),
    reread: (next: BoardSnapshot) => act(() => fake.screen.session.set({ ...fake.screen.session.getSnapshot(), board: next })),
  }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const grid = () => screen.getByRole('group', { name: '읽은 대로' })
const cells = () => within(grid()).getAllByRole('button')
const nameOf = (element: Element | null) => element?.getAttribute('aria-label')
const dialog = () => within(screen.getByRole('dialog'))
const radio = (name: string) => dialog().getByRole('radio', { name }) as HTMLInputElement
const check = (name: string) => dialog().getByRole('checkbox', { name }) as HTMLInputElement

describe('읽은 결과 겹쳐 보기', () => {
  it('칸마다 읽은 값을 이름으로 알려 준다', () => {
    show(readOf('BPPTB', { '1:1': { bankerPair: true }, '3:1': { playerPair: true, bankerPair: true } }))
    const names = cells().map(nameOf)
    expect(names).toContain('1열 1행 뱅커, 뱅커 페어')
    expect(names).toContain('2열 1행 플레이어')
    expect(names).toContain('2열 2행 플레이어, 타이 표시')
    expect(names).toContain('3열 1행 뱅커, 뱅커 페어, 플레이어 페어')
    expect(names).toContain('1열 2행 빈칸')
  })

  it.each([
    ['BPPTB', 12],
    ['BP'.repeat(6), 14],
    // 프로필이 41열까지만 읽는다.
    ['BP'.repeat(20), 41],
  ])('%s는 %i열을 보여 준다', (code, columns) => {
    show(readOf(code))
    expect(cells()).toHaveLength(columns * 6)
  })

  it('표시 문자 설정을 따르고, 끄면 원래 화면만 남긴다', async () => {
    const { user } = show(readOf('BP'), { settings: { markStyle: 'hanzi' } })
    expect(button('1열 1행 뱅커').textContent).toBe('庄')
    expect(button('2열 1행 플레이어').textContent).toBe('闲')
    const overlay = screen.getByRole('checkbox', { name: '읽은 결과 겹쳐 보기' }) as HTMLInputElement
    expect(overlay.checked).toBe(true)
    await user.click(overlay)
    expect(button('1열 1행 뱅커').textContent).toBe('')
    await user.click(overlay)
    expect(button('1열 1행 뱅커').textContent).toBe('庄')
  })

  it('겹쳐 보기를 꺼도 잘 읽히지 않은 칸의 강조는 남긴다', async () => {
    const { user } = show(readOf('BPB', { '2:1': { confidence: 0.4 } }))
    const warned = () => cells().filter((cell) => cell.hasAttribute('data-unsure')).map(nameOf)
    expect(warned()).toEqual(['2열 1행 플레이어, 확인해 주세요'])
    await user.click(screen.getByRole('checkbox', { name: '읽은 결과 겹쳐 보기' }))
    expect(warned()).toEqual(['2열 1행 플레이어, 확인해 주세요'])
  })
})

describe('키보드', () => {
  it('Tab은 한 번만 멈추고 방향키로 옮긴다', async () => {
    const { user } = show(readOf('BPPTB'))
    expect(cells().filter((cell) => cell.tabIndex === 0).map(nameOf)).toEqual(['3열 1행 뱅커'])
    act(() => cells().find((cell) => cell.tabIndex === 0)?.focus())
    const focused = () => nameOf(document.activeElement)
    await user.keyboard('{ArrowLeft}{ArrowDown}')
    expect(focused()).toBe('2열 2행 플레이어, 타이 표시')
    expect(cells().filter((cell) => cell.tabIndex === 0).map(nameOf)).toEqual([focused()])
    await user.keyboard('{Home}')
    expect(focused()).toBe('1열 2행 빈칸')
    await user.keyboard('{ArrowLeft}{ArrowUp}{ArrowUp}')
    expect(focused()).toBe('1열 1행 뱅커')
    await user.keyboard('{End}')
    expect(focused()).toBe('12열 1행 빈칸')
    await user.keyboard('{ArrowRight}')
    expect(focused()).toBe('12열 1행 빈칸')
  })

  it('확인할 칸이 있으면 그 칸부터 시작한다', () => {
    show(readOf('BPBPB', { '2:1': { confidence: 0.3 } }))
    expect(cells().filter((cell) => cell.tabIndex === 0).map(nameOf)).toEqual(['2열 1행 플레이어, 확인해 주세요'])
  })
})

describe('칸 고치기', () => {
  it('읽은 값에서 시작해 고친 값을 알린다', async () => {
    const { user, correctCell } = show(readOf('BPPTB', { '2:2': { bankerPair: true } }))
    await user.click(button('2열 2행 플레이어, 타이 표시, 뱅커 페어'))
    expect(screen.getByRole('dialog', { name: '2열 2행 고치기' })).toBeTruthy()
    expect([radio('뱅커').checked, radio('플레이어').checked, radio('빈칸').checked]).toEqual([false, true, false])
    expect([check('타이 표시').checked, check('뱅커 페어').checked, check('플레이어 페어').checked]).toEqual([true, true, false])
    await user.click(radio('뱅커'))
    await user.click(check('뱅커 페어'))
    await user.click(check('플레이어 페어'))
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    expect(correctCell).toHaveBeenCalledExactlyOnceWith({ col: 1, row: 1, winner: 'banker', tieMark: true, playerPair: true, bankerPair: false })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button('2열 2행 뱅커, 타이 표시, 플레이어 페어')).toBeTruthy()
  })

  it('빈칸으로 바꾸면 표시를 끄고 막는다. 결과를 다시 고르면 되돌아온다', async () => {
    const { user, correctCell } = show(readOf('BPT'))
    await user.click(button('2열 1행 플레이어, 타이 표시'))
    await user.click(radio('빈칸'))
    expect([check('타이 표시').checked, check('타이 표시').disabled, check('뱅커 페어').disabled, check('플레이어 페어').disabled]).toEqual([false, true, true, true])
    await user.click(radio('플레이어'))
    expect([check('타이 표시').checked, check('타이 표시').disabled]).toEqual([true, false])
    await user.click(radio('빈칸'))
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    expect(correctCell).toHaveBeenCalledExactlyOnceWith({ col: 1, row: 0, winner: null, tieMark: false, playerPair: false, bankerPair: false })
  })

  it('빈칸을 눌러 빠뜨린 판을 넣는다', async () => {
    const { user, correctCell } = show(readOf('B'))
    await user.click(button('2열 1행 빈칸'))
    expect(radio('빈칸').checked).toBe(true)
    await user.click(radio('플레이어'))
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    expect(correctCell).toHaveBeenCalledExactlyOnceWith({ col: 1, row: 0, winner: 'player', tieMark: false, playerPair: false, bankerPair: false })
  })

  it('화면이 다시 읽혀도 열어 둔 값이 바뀌지 않고, 취소하면 고치지 않는다', async () => {
    const { user, correctCell, reread } = show(readOf('BP'))
    await user.click(button('2열 1행 플레이어'))
    await user.click(check('뱅커 페어'))
    reread(readOf('B'))
    reread(readOf('BP', { '2:1': { playerPair: true } }))
    expect([radio('플레이어').checked, check('뱅커 페어').checked, check('플레이어 페어').checked]).toEqual([true, true, false])
    await user.click(dialog().getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(correctCell).not.toHaveBeenCalled()
  })
})

describe('잘 읽히지 않은 칸', () => {
  it('목록에서 눌러 고치면 그 칸으로 초점이 간다', async () => {
    const { user } = show(readOf('BPPB', { '2:2': { confidence: 0.2 }, '3:1': { confidence: 0.59 } }))
    expect(screen.getByText('잘 읽히지 않은 칸 2개')).toBeTruthy()
    // 값이 맞으면 그대로 고치기를 눌러 확인할 수 있다.
    await user.click(button('2열 2행 플레이어'))
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    expect(screen.getByText('잘 읽히지 않은 칸 1개')).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(within(grid()).getByRole('button', { name: '2열 2행 플레이어' })))
  })

  it('너무 많으면 앞의 12칸만 늘어놓고 나머지 수를 적는다', () => {
    const low = Object.fromEntries(Array.from({ length: 15 }, (_, index) => [`${index + 1}:1`, { confidence: 0.1 }]))
    show(readOf('BP'.repeat(8), low))
    expect(screen.getByText('잘 읽히지 않은 칸 15개')).toBeTruthy()
    expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(12)
    expect(screen.getByText('외 3칸')).toBeTruthy()
  })

  it('없으면 모두 잘 읽혔다고 알린다', () => {
    show(readOf('BPPB', { '2:2': { confidence: 0.6 } }))
    expect(screen.getByText('모든 칸이 잘 읽혔어요')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('빈칸이 가려졌으면 잘 읽혔다고 하지 않는다', () => {
    show({ ...readOf('BPPB'), minConfidence: 0.1 })
    expect(screen.queryByText('모든 칸이 잘 읽혔어요')).toBeNull()
    expect(screen.getByText(/^대로의 빈 곳에 다른 것이 보여요/)).toBeTruthy()
  })

  describe('가려진 빈칸', () => {
    /** '열:행'(1부터)의 빈칸을 가려진 것으로 만든다. */
    const hidden = (board: BoardSnapshot, ...places: string[]): BoardSnapshot => {
      const covered = places.map((place) => {
        const [col, row] = place.split(':').map(Number)
        return { col: col! - 1, row: row! - 1, confidence: 0.1 }
      })
      return { ...board, covered, minConfidence: 0.1 }
    }
    const listed = () => within(screen.getByRole('list')).getAllByRole('button').map((item) => item.textContent)

    it('잘 읽히지 않은 칸과 함께 열, 행 순서로 늘어놓고 칸에도 표시한다', () => {
      show(hidden(readOf('BPPB', { '2:2': { confidence: 0.2 } }), '3:2', '1:3', '20:1'))
      expect(screen.getByText('잘 읽히지 않은 칸 4개')).toBeTruthy()
      expect(listed()).toEqual(['1열 3행 빈칸', '2열 2행 플레이어', '3열 2행 빈칸', '20열 1행 빈칸'])
      expect(cells().filter((cell) => cell.hasAttribute('data-unsure')).map(nameOf)).toEqual([
        '1열 3행 빈칸, 확인해 주세요',
        '2열 2행 플레이어, 확인해 주세요',
        '3열 2행 빈칸, 확인해 주세요',
        '20열 1행 빈칸, 확인해 주세요',
      ])
      expect(screen.getByText(/^대로의 빈 곳에 다른 것이 보여요/)).toBeTruthy()
    })

    it('눌러서 빈칸으로 저장하면 목록에서 사라진다', async () => {
      const { user, correctCell } = show(hidden(readOf('BPPB'), '4:2'))
      await user.click(within(screen.getByRole('list')).getByRole('button', { name: '4열 2행 빈칸' }))
      expect(radio('빈칸').checked).toBe(true)
      await user.click(dialog().getByRole('button', { name: '고치기' }))
      expect(correctCell).toHaveBeenCalledExactlyOnceWith({ col: 3, row: 1, winner: null, tieMark: false, playerPair: false, bankerPair: false })
      expect(screen.queryByRole('list')).toBeNull()
      expect(screen.getByText('모든 칸이 잘 읽혔어요')).toBeTruthy()
    })

    it('잘못 읽은 칸과 합쳐 12칸이 넘으면 나머지 수를 적는다', () => {
      const low = Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`${index + 1}:1`, { confidence: 0.1 }]))
      show(hidden(readOf('BPBP', low), ...Array.from({ length: 10 }, (_, index) => `${index + 3}:6`)))
      expect(listed()).toHaveLength(12)
      expect(screen.getByText('외 2칸')).toBeTruthy()
    })

    it('화면이 어두워지는 것처럼 한꺼번에 가려지면 칸마다 묻지 않고 안내만 한다', () => {
      const everywhere = Array.from({ length: 13 }, (_, index) => `${index + 20}:6`)
      const { reread } = show(readOf('BPPB'))
      const before = cells().length
      reread(hidden(readOf('BPPB'), ...everywhere))
      expect(cells()).toHaveLength(before)
      expect(screen.queryByRole('list')).toBeNull()
      expect(cells().some((cell) => cell.hasAttribute('data-unsure'))).toBe(false)
      expect(screen.getByText(/^대로의 빈 곳에 다른 것이 보여요/)).toBeTruthy()
    })

    it('먼 열의 칸을 빈칸으로 확인해도 그 칸이 남아 초점을 잃지 않는다', async () => {
      const { user } = show(hidden(readOf('BPPB'), '20:3'))
      await user.click(within(screen.getByRole('list')).getByRole('button', { name: '20열 3행 빈칸' }))
      await user.click(dialog().getByRole('button', { name: '고치기' }))
      expect(screen.queryByRole('list')).toBeNull()
      await waitFor(() => expect(nameOf(document.activeElement)).toBe('20열 3행 빈칸'))
    })
  })

  it.each([
    ['no-match', false],
    ['unreadable', false],
    ['too-small', false],
    // 칸은 제대로 읽었지만 순서만 정하지 못한 경우다.
    ['too-many-ties', true],
    ['scrolled', true],
  ] as const)('읽은 결과의 문제가 %s이면 잘 읽혔다고 하는지: %s', (problem, isClear) => {
    show(readOf('BPPB'), { problem, candidates: [] })
    expect(screen.queryByText('모든 칸이 잘 읽혔어요') !== null).toBe(isClear)
  })

  it('아직 읽지 못했으면 아무 판단도 하지 않는다', () => {
    show(undefined)
    expect(screen.getByLabelText('공유한 화면')).toBeTruthy()
    expect(screen.queryByText('모든 칸이 잘 읽혔어요')).toBeNull()
  })
})

it('위치가 어긋났으면 영역 맞추기로 돌아간다', async () => {
  const { user, screen: capture } = show(readOf('BPPB'))
  await user.click(button('위치 다시 맞추기'))
  expect(capture.session.getSnapshot().state).toBe('calibrating')
})

it.each([
  ['en', 'Big Road as read', 'Column 1, row 1, Banker, Tie mark', 'Every cell was read clearly'],
  ['zh-Hans', '读取的大路', '第1列第1行 庄, 和局标记', '所有格子都已清楚读取'],
] as const)('%s로도 보여 준다', (locale, label, cell, clear) => {
  show(readOf('BT'), { settings: { locale } })
  expect(screen.getByRole('group', { name: label })).toBeTruthy()
  expect(button(cell)).toBeTruthy()
  expect(screen.getByText(clear)).toBeTruthy()
})

describe('진짜 자동 인식 서비스와 함께', () => {
  let services: Awaited<ReturnType<typeof createServices>>
  const camera = createFakeScreen()

  beforeEach(async () => {
    services = await createServices({
      dbName: 't',
      indexedDB: new IDBFactory(),
      now: () => 1_000_000,
      newId: createIds(),
      detectLocale: () => 'ko',
      locks: createFakeLocks(),
      createChannel: createFakeChannels(),
      schedule: createManualTimer().schedule,
      fetch: async () => new Response('{"disabled":[]}'),
      env: { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} },
      openScreen: camera.open,
    })
  })
  afterEach(() => {
    cleanup()
    services.dispose()
  })

  function Steps() {
    const { state } = useCapture()
    return state === 'calibrating' ? <RegionEditor /> : state === 'syncing' ? <BoardReview /> : null
  }

  it('가려진 빈칸을 빈칸이라고 확인하면 다음 장면에서도 목록에 다시 나오지 않는다', async () => {
    const user = userEvent.setup()
    const { capture } = services
    const hidden = { ...boardOf('BPPB'), covered: [{ col: 4, row: 2, confidence: 0.1 }], minConfidence: 0.1 }
    const frames = () => {
      for (let index = 0; index < 3; index += 1) act(() => camera.frame(hidden))
    }
    await capture.selectScreen(PROFILE_ID)
    render(
      <ServicesContext value={services}>
        <Steps />
      </ServicesContext>,
    )
    act(() => camera.frame(hidden))
    await act(() => until(() => capture.getSnapshot().region !== undefined))
    act(() => capture.confirmRegion())
    frames()
    await user.click(within(screen.getByRole('list')).getByRole('button', { name: '5열 3행 빈칸' }))
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    frames()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText(/^대로의 빈 곳에 다른 것이 보여요/)).toBeNull()
  })

  it('옮긴 자리로 다시 읽고, 잘못 읽은 칸을 고치면 순서가 정해진다. 그동안 기록은 바뀌지 않는다', async () => {
    const user = userEvent.setup()
    const { capture, recorder } = services
    const recorded = () => recorder.getSnapshot().shoe?.rounds ?? []
    // 2열 2행의 플레이어를 뱅커로 잘못 읽는 화면
    const right = boardOf('BPPB')
    const wrong = { ...right, cells: right.cells.map((cell) => (cell.col === 1 && cell.row === 1 ? { ...cell, winner: 'banker' as const } : cell)) }
    const frames = (count: number) => {
      for (let index = 0; index < count; index += 1) act(() => camera.frame(wrong))
    }

    await capture.selectScreen(PROFILE_ID)
    render(
      <ServicesContext value={services}>
        <Steps />
      </ServicesContext>,
    )
    frames(1)
    await act(() => until(() => capture.getSnapshot().region !== undefined))
    const before = camera.target()
    act(() => button(/^왼쪽 위 모서리/).focus())
    await user.keyboard('{ArrowRight}')
    expect(camera.target().region?.x).toBeCloseTo((before.region?.x ?? 0) + 1 / camera.size.width, 10)
    expect(camera.target().turn).toBeGreaterThan(before.turn)

    frames(1)
    act(() => capture.confirmRegion())
    frames(3)
    expect(capture.getSnapshot()).toMatchObject({ state: 'syncing', candidates: [], problem: 'no-match' })
    await user.click(button('2열 2행 뱅커'))
    frames(3)
    await user.click(radio('플레이어'))
    frames(3)
    expect(radio('플레이어').checked).toBe(true)
    await user.click(dialog().getByRole('button', { name: '고치기' }))
    expect(capture.getSnapshot().candidates).toEqual([winnersOf('BPPB')])
    // 같은 곳을 계속 잘못 읽어도 고친 값을 보여 준다.
    frames(3)
    expect(button('2열 2행 플레이어')).toBeTruthy()
    expect(recorded()).toEqual([])

    await user.click(button('위치 다시 맞추기'))
    expect(button('자동으로 맞추기')).toBeTruthy()
    expect(recorded()).toEqual([])
  })
})
