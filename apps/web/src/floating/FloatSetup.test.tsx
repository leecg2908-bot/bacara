// @vitest-environment jsdom
import { SCREEN_PROFILES, planTies } from '@scoreboard/vision'
import type { BoardSnapshot, CaptureSession } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { boardOf, createFakeScreen, LOCATED, PROFILE_ID } from '../capture/testing/fakeScreen.ts'
import { createServices } from '../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer } from '../state/testing/fakes.ts'
import type { Services } from '../state/types.ts'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { AndroidFloating } from './AndroidFloating.tsx'

type Session = Partial<CaptureSession<MediaStream>>

const SOURCE = { width: 1080, height: 2400 }
const REGION = { x: 0.1, y: 0.5, width: 0.8, height: 0.2 }
const OTHER = { ...REGION, y: 0.3 }
const NOT_READ: Session = { sourceSize: SOURCE, region: REGION, candidates: [], problem: 'unreadable' }
const read = (code: string): Session => ({ sourceSize: SOURCE, region: REGION, board: look(winnersOf(code), SCREEN_PROFILES[0]!), candidates: [winnersOf(code)], relation: 'continues' })

const running: Array<{ dispose(): void }> = []
beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  cleanup()
  for (const services of running.splice(0)) services.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const draw = (services: Services) =>
  render(
    <ServicesContext value={services}>
      <AndroidFloating android={services.android!}>
        <p>앱 화면</p>
      </AndroidFloating>
    </ServicesContext>,
  )

function show(capture: Session, options: Parameters<typeof fakeServices>[0] = {}) {
  const { services, screen: fake } = fakeServices({ shoes: [shoeOf('BPT')], android: { isFloating: true }, ...options, capture: { state: 'calibrating', ...capture } })
  const spies = {
    locate: vi.spyOn(services.capture, 'locate').mockResolvedValue(false),
    confirmRegion: vi.spyOn(services.capture, 'confirmRegion'),
    adjustRegion: vi.spyOn(services.capture, 'adjustRegion'),
    confirmBoard: vi.spyOn(services.capture, 'confirmBoard'),
  }
  draw(services)
  return {
    services,
    ...spies,
    patch: (value: Session) => act(() => fake.session.set({ ...fake.session.getSnapshot(), ...value })),
    pass: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
  }
}
const button = (name: string) => screen.queryByRole('button', { name })
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const SEARCHING = '화면에서 로드 판을 찾고 있어요'
const HIDDEN = '로드 판이 보이게 해 주세요. 창이 가리면 옮겨 주세요'

it('타이의 자리를 정해야 하면 결과 확인으로 넘기고 앱에서 정하게 한다', async () => {
  const code = 'BTTPTTTBTPTB'
  const board = boardOf(code)
  const { confirmRegion, locate, pass } = show({ ...NOT_READ, board, problem: 'too-many-ties', tiePlan: planTies(board, SCREEN_PROFILES[0]!)! })
  expect(confirmRegion).toHaveBeenCalledOnce()
  await pass(10_000)
  expect(locate).not.toHaveBeenCalled()
  expect(screen.getByText('타이가 나온 자리를 앱에서 정해 주세요')).toBeTruthy()
  expect(button('앱에서 확인')).toBeTruthy()
})

describe('라이브 화면을 기다릴 때', () => {
  it.each([
    ['장면을 받지 못했으면', {}],
    ['앱이 아직 화면을 가리면', { sourceSize: SOURCE, isCovered: true }],
  ] as const)('%s 기다린다고 알리고 찾지 않는다', async (_, capture) => {
    const { locate, pass } = show(capture)
    expect(screen.getByText('라이브 화면을 기다리고 있어요')).toBeTruthy()
    await pass(10_000)
    expect(locate).not.toHaveBeenCalled()
  })

  it('검은 화면이면 읽을 수 없다고 알리고, 직접 입력은 그대로 된다', async () => {
    const { locate, pass, services } = show({ ...NOT_READ, isBlack: true })
    expect(screen.getByText('이 화면은 읽을 수 없어요. 수동으로 입력해 주세요')).toBeTruthy()
    await press('뱅커')
    expect(services.recorder.getSnapshot().shoe?.rounds).toHaveLength(4)
    await pass(10_000)
    expect(locate).not.toHaveBeenCalled()
  })
})

describe('로드 판 찾기', () => {
  it('세션이 처음 찾는 동안에는 따로 찾지 않는다', async () => {
    const { locate, pass } = show({ sourceSize: SOURCE })
    expect(screen.getByText(SEARCHING)).toBeTruthy()
    await pass(10_000)
    expect(locate).not.toHaveBeenCalled()
  })

  it('읽히지 않으면 3초마다 다시 찾고, 두 번 못 찾으면 창을 옮겨 달라고 한다', async () => {
    const { locate, pass } = show(NOT_READ)
    expect(screen.getByText(SEARCHING)).toBeTruthy()
    await pass(2900)
    expect(locate).not.toHaveBeenCalled()
    await pass(200)
    expect(locate).toHaveBeenCalledTimes(1)
    // 처음 한 번은 세션이 찾았다.
    expect(screen.getByText(HIDDEN)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '창 옮기기' })).toHaveLength(2)
    await pass(3000)
    expect(locate).toHaveBeenCalledTimes(2)
  })

  it('앞의 찾기가 끝나야 다음을 시작한다', async () => {
    const { locate, pass } = show(NOT_READ)
    let answer: (found: boolean) => void = () => {}
    locate.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await pass(12_000)
    expect(locate).toHaveBeenCalledTimes(1)
    answer(false)
    await pass(3000)
    expect(locate).toHaveBeenCalledTimes(2)
  })

  it('찾은 자리를 창이 가리면 바로 옮겨 달라고 한다', () => {
    show({ sourceSize: SOURCE, region: REGION, isCovered: true })
    expect(screen.getByText(HIDDEN)).toBeTruthy()
  })

  it('읽었지만 순서를 알 수 없는 화면은 다시 찾지 않고 이유를 알린다', async () => {
    const { locate, pass } = show({ ...NOT_READ, problem: 'scrolled' })
    expect(screen.getByText('처음부터의 순서를 알 수 없어요. 다음 슈부터 연결해 주세요')).toBeTruthy()
    expect(button('앱에서 확인')).toBeTruthy()
    await pass(10_000)
    expect(locate).not.toHaveBeenCalled()
  })

  it('찾은 로드 판의 결과가 계속 맞지 않으면, 다시 찾으면서 창을 옮기라는 말 대신 이유와 앱에서 확인을 보인다', async () => {
    const { locate, pass } = show({ ...NOT_READ, problem: 'no-match' })
    expect(screen.getByText(SEARCHING)).toBeTruthy()
    await pass(3100)
    expect(screen.getByText('읽은 결과가 서로 맞지 않아요')).toBeTruthy()
    expect(button('앱에서 확인')).toBeTruthy()
    await pass(3000)
    expect(locate).toHaveBeenCalledTimes(2)
  })

  it.each(['calibrating', 'syncing'] as const)('%s: 찾은 로드 판이 작아서 읽지 못하면, 다시 찾으면서 창을 옮기라는 말 대신 작다고 알린다', async (state) => {
    const { locate, pass } = show({ ...NOT_READ, state, problem: 'too-small' })
    await pass(3100)
    expect(screen.getByText('로드 판이 작아서 읽지 못했어요. 위치를 다시 맞춰 주세요')).toBeTruthy()
    expect(button('앱에서 확인')).toBeTruthy()
    await pass(3000)
    expect(locate).toHaveBeenCalledTimes(2)
  })

  it('읽히면 스스로 결과 확인으로 넘어간다. 가려져 있으면 넘어가지 않는다', () => {
    const { confirmRegion, patch } = show({ ...read('BPTB'), isCovered: true })
    expect(confirmRegion).not.toHaveBeenCalled()
    patch({ isCovered: false })
    expect(confirmRegion).toHaveBeenCalledOnce()
    expect(button('자동 기록 시작')).toBeTruthy()
  })

  it('저장된 자리에서 읽히지 않으면 영역 맞추기로 돌아가 다시 찾는다', async () => {
    const { adjustRegion, locate, pass } = show({ ...NOT_READ, state: 'syncing' })
    await pass(3100)
    expect(adjustRegion).toHaveBeenCalledBefore(locate)
    expect(locate).toHaveBeenCalledOnce()
  })

  it('앱에서 맞추는 동안에는 찾지도 넘어가지도 않는다', async () => {
    const { confirmRegion, locate, pass, patch } = show(NOT_READ, { android: {} })
    await pass(10_000)
    patch(read('BPTB'))
    expect(locate).not.toHaveBeenCalled()
    expect(confirmRegion).not.toHaveBeenCalled()
  })

  it.each(['calibrating', 'syncing'] as const)('%s: 앱에서 직접 맞춘 자리는 창으로 돌아와도 바꾸지 않는다', async (state) => {
    const { locate, adjustRegion, pass, services } = show({ ...NOT_READ, state, isHandPlaced: true })
    expect(screen.getByText('집계를 읽지 못했어요. 위치를 다시 맞춰 주세요')).toBeTruthy()
    await pass(10_000)
    expect(locate).not.toHaveBeenCalled()
    expect(adjustRegion).not.toHaveBeenCalled()
    await press('앱에서 확인')
    expect(services.android!.isFloating.getSnapshot()).toBe(false)
    expect(window.location.pathname).toBe('/capture')
  })

  it('직접 맞춘 자리라도 읽히면 넘어간다', () => {
    const { confirmRegion, patch } = show({ ...NOT_READ, isHandPlaced: true })
    patch(read('BPTB'))
    expect(confirmRegion).toHaveBeenCalledOnce()
  })

  it('앱을 보는 사이에 세션이 스스로 옮긴 자리는 직접 맞춘 것이 아니므로 계속 찾는다', async () => {
    const { locate, pass, patch, services } = show({ ...NOT_READ, region: OTHER }, { android: {} })
    patch({ region: REGION })
    act(() => services.android!.leave())
    await pass(3100)
    expect(locate).toHaveBeenCalledOnce()
  })
})

describe('읽은 결과', () => {
  const syncing = (value: Session): Session => ({ state: 'syncing', ...value })

  it('판 수와 마지막 판을 보이고, 누를 때만 지금 슈에 이어서 시작한다', async () => {
    const { confirmBoard, patch } = show(syncing(read('BPTBPPBB')))
    expect(screen.getByText('화면에서 8판을 읽었어요')).toBeTruthy()
    expect(screen.getByRole('img', { name: '4판 뱅커, 5판 플레이어, 6판 플레이어, 7판 뱅커, 8판 뱅커' })).toBeTruthy()
    patch(read('BPTBPPBBB'))
    expect(confirmBoard).not.toHaveBeenCalled()
    await press('자동 기록 시작')
    expect(confirmBoard).toHaveBeenCalledExactlyOnceWith(winnersOf('BPTBPPBBB'), 'continue')
    expect(window.location.pathname).toBe('/')
  })

  it('시작하지 못하면 이유를 보이고 화면 연결에 그대로 둔다', async () => {
    const { confirmBoard } = show(syncing(read('BPTB')))
    confirmBoard.mockResolvedValueOnce({ reason: 'ended' })
    await press('자동 기록 시작')
    expect(screen.getByText('그사이에 자동 인식 상태가 바뀌었어요. 지금 상태를 다시 봐 주세요.')).toBeTruthy()
    expect(window.location.pathname).toBe('/capture')
    await press('다시 시도')
    expect(confirmBoard).toHaveBeenCalledTimes(2)
    expect(window.location.pathname).toBe('/')
  })

  it('시작하지 못한 뒤에 화면의 판이 바뀌면 새로 읽은 판을 먼저 보인다', async () => {
    const { confirmBoard, patch } = show(syncing(read('BPTB')))
    confirmBoard.mockResolvedValueOnce({ reason: 'ended' })
    await press('자동 기록 시작')
    patch(read('BPTB'))
    expect(button('다시 시도')).toBeTruthy()
    patch(read('BPTBP'))
    // 보여 준 적 없는 판을 [다시 시도]로 기록에 넣지 않는다.
    expect(button('다시 시도')).toBeNull()
    expect(screen.getByText('화면에서 5판을 읽었어요')).toBeTruthy()
    expect(button('자동 기록 시작')).toBeTruthy()
  })

  it('안내가 바뀌어도 화면 낭독기가 읽는 자리는 그대로여서 바뀐 글을 놓치지 않는다', async () => {
    const { confirmBoard, patch } = show(syncing({ sourceSize: SOURCE, region: REGION }))
    const spoken = screen.getByText(SEARCHING)
    expect(spoken.getAttribute('role')).toBe('status')
    patch(read('BPTB'))
    expect(spoken.isConnected && spoken.textContent).toBe('화면에서 4판을 읽었어요')
    confirmBoard.mockResolvedValueOnce({ reason: 'ended' })
    await press('자동 기록 시작')
    expect(spoken.isConnected && spoken.textContent).toMatch(/^그사이에/)
    patch({ isCovered: true })
    expect(spoken.isConnected && spoken.textContent).toBe(HIDDEN)
  })

  const unsure = read('BPTB')
  it.each([
    ['기록과 다르면', { ...read('PPPP'), relation: 'differs' }, '내 기록과 화면이 달라요'],
    ['순서가 여럿이면', { ...read('BPTB'), candidates: [winnersOf('BPTB'), winnersOf('BPBT')] }, '화면에 맞는 순서가 여러 개예요'],
    ['잘 읽히지 않은 칸이 있으면', { ...unsure, board: { ...unsure.board!, minConfidence: 0.3 } }, '잘 읽히지 않은 칸이 있어요'],
    ['결과가 서로 맞지 않으면', { ...NOT_READ, problem: 'no-match' }, '읽은 결과가 서로 맞지 않아요'],
  ] as [string, Session, string][])('%s 시작 버튼 대신 이유와 앱에서 확인을 보인다', async (_, value, reason) => {
    const { services } = show(syncing(value))
    expect(screen.getByText(reason)).toBeTruthy()
    expect(button('자동 기록 시작')).toBeNull()
    await press('앱에서 확인')
    expect(services.android!.isFloating.getSnapshot()).toBe(false)
  })

  it('읽은 뒤에 창이 가리면 시작하지 않고 옮겨 달라고 한다', () => {
    show(syncing({ ...read('BPTB'), isCovered: true }))
    expect(button('자동 기록 시작')).toBeNull()
    expect(screen.getByText(HIDDEN)).toBeTruthy()
  })
})

it('실제 세션과 이으면 화면을 고른 뒤 창에서 시작 버튼 하나로 자동 기록까지 간다', async () => {
  const shared = createFakeScreen()
  const { services: fake } = fakeServices({ android: {} })
  const services = await createServices({
    dbName: 'float',
    indexedDB: new IDBFactory(),
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: createManualTimer().schedule,
    fetch: async () => new Response('{}', { status: 503 }),
    env: { navigator: { onLine: true, userAgent: 'x' }, Capacitor: {}, addEventListener: () => {}, removeEventListener: () => {} },
    createAndroidApp: async () => ({ ...fake.android!, openScreen: shared.open }),
  })
  running.push(services)
  const frames = async (board: BoardSnapshot) => {
    for (let index = 0; index < 4; index += 1) await act(async () => shared.frame(board))
  }
  const recorded = () => services.recorder.getSnapshot().shoe?.rounds.length ?? 0
  draw(services)

  // 처음에는 찾지 못해 가운데 자리에서 시작한다.
  shared.located = null
  await act(async () => void (await services.capture.selectScreen(PROFILE_ID)))
  act(() => {
    shared.cover()
    services.android!.leave()
  })
  expect(screen.getByText('라이브 화면을 기다리고 있어요')).toBeTruthy()
  await frames({ ...boardOf(''), counts: null })
  expect(services.capture.getSnapshot().problem).toBe('unreadable')
  shared.located = LOCATED
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(services.capture.getSnapshot().region).toEqual(LOCATED)
  await frames(boardOf('BPP'))
  expect(services.capture.getSnapshot().state).toBe('syncing')
  expect(recorded()).toBe(0)

  await press('자동 기록 시작')
  expect(services.capture.getSnapshot().state).toBe('tracking')
  expect(recorded()).toBe(3)
  await frames(boardOf('BPPB'))
  expect(recorded()).toBe(4)
})
