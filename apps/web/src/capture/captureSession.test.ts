import type { Round, Winner } from '@scoreboard/core'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { BoardSnapshot } from '@scoreboard/vision'
import { toCode, winnersOf } from '@scoreboard/vision/testing'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServices, type ServicesOptions } from '../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from '../state/testing/fakes.ts'
import { LOCATED, PROFILE_ID, boardOf, createFakeScreen } from './testing/fakeScreen.ts'

afterEach(() => vi.restoreAllMocks())

const SAMPLE = 'BPPPBPPPPPBPPBBPBPBBPB'
const input = (winner: Winner) => ({ winner, playerPair: false, bankerPair: false })
const codeOf = (rounds: readonly Pick<Round, 'winner'>[] = []) => toCode(rounds.map((round) => round.winner))

async function setup(code = '', overrides: ServicesOptions = {}) {
  const screen = createFakeScreen()
  const clock = { t: 1_000_000 }
  let flags = '{"disabled":[]}'
  const options: ServicesOptions = {
    dbName: 't',
    indexedDB: new IDBFactory(),
    now: () => clock.t,
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: createManualTimer().schedule,
    fetch: async (path) => (String(path).startsWith('/config/') ? new Response(flags) : new Response('{}', { status: 503 })),
    env: { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} },
    openScreen: screen.open,
    ...overrides,
  }
  const services = await createServices(options)
  for (const winner of winnersOf(code)) services.recorder.record(input(winner))
  if (code) await until(() => services.device.getSnapshot().saveState === 'saved')
  const { capture, recorder } = services

  /** 같은 화면을 seconds초 동안 0.5초마다 보여 준다. */
  const show = (shown: string | BoardSnapshot | null, seconds = 1.5) => {
    const board = typeof shown === 'string' ? boardOf(shown) : shown
    for (let count = 0; count < seconds * 2; count += 1) {
      clock.t += 500
      screen.frame(board)
    }
  }
  const session = () => capture.getSnapshot()
  const rounds = () => recorder.getSnapshot().shoe?.rounds ?? []
  const ready = () => until(() => recorder.getSnapshot().status === 'ready')
  /** 화면을 고르고 로드 판을 찾은 상태까지 */
  const share = async (shown = '') => {
    expect(await capture.selectScreen(PROFILE_ID)).toBe('started')
    show(shown, 0.5)
    await until(() => session().region !== undefined)
    show(shown, 0.5)
  }
  /** 결과를 확인하고 자동 기록을 시작한 상태까지 */
  const track = async (shown: string) => {
    await share(shown)
    capture.confirmRegion()
    show(shown)
    expect(await capture.confirmBoard(session().candidates[0] ?? [], 'continue')).toBeNull()
    expect(session().state).toBe('tracking')
  }
  return {
    services, options, screen, clock, capture, recorder, show, session, rounds, ready, share, track,
    record: () => codeOf(rounds()),
    setFlags: (body: string) => {
      flags = body
    },
  }
}

describe('화면 선택', () => {
  it('취소하거나 실패하면 수동 입력 그대로다', async () => {
    const { capture, screen, session } = await setup()
    screen.refuse = new DOMException('denied', 'NotAllowedError')
    expect(await capture.selectScreen(PROFILE_ID)).toBe('cancelled')
    screen.refuse = new DOMException('Permission denied by system', 'NotAllowedError')
    expect(await capture.selectScreen(PROFILE_ID)).toBe('blocked')
    screen.refuse = new DOMException('broken', 'NotReadableError')
    expect(await capture.selectScreen(PROFILE_ID)).toBe('failed')
    expect(session()).toEqual({ state: 'idle', isBlack: false, candidates: [], diff: [], shouldRealign: false })
  })

  it('고르면 로드 판을 찾아 맞추고 읽은 값을 보여 준다. 기록은 바뀌지 않는다', async () => {
    const { share, session, screen, record } = await setup()
    await share('BPP')
    expect(session()).toMatchObject({
      state: 'calibrating', profileId: PROFILE_ID, region: LOCATED, sourceSize: screen.size, isBlack: false, minConfidence: 1, relation: 'continues',
      candidates: [winnersOf('BPP')], board: { counts: { total: 3 } }, preview: { id: 'stream-1' },
    })
    expect(screen.target()).toMatchObject({ profileId: PROFILE_ID, region: LOCATED, keepsFrame: true })
    expect(record()).toBe('')
  })

  it('찾지 못하면 로드 판과 비율이 같은 영역을 화면 안에 둔다', async () => {
    const { share, session, screen } = await setup()
    screen.located = null
    await share('')
    const { region } = session()
    const { width, height } = screen.size
    const panel = SCREEN_PROFILES[0]!.panelSize
    expect((region!.width * width) / (region!.height * height)).toBeCloseTo(panel.width / panel.height)
    expect(Math.min(region!.x, region!.y)).toBeGreaterThanOrEqual(0)
    expect(Math.max(region!.x + region!.width, region!.y + region!.height)).toBeLessThanOrEqual(1)
    expect(session().state).toBe('calibrating')
  })

  it('고른 사이에 프로필이 꺼졌으면 시작하지 않고 이유를 알린다', async () => {
    const { capture, setFlags, screen, session } = await setup()
    setFlags(`{"disabled":["${PROFILE_ID}"]}`)
    expect(await capture.selectScreen(PROFILE_ID)).toBe('started')
    await until(() => session().state === 'lost')
    expect(session()).toMatchObject({ lostReason: 'profile-off', profileId: PROFILE_ID })
    expect(screen.stopped).toBe(1)
  })

  it('꺼진 프로필과 화면 공유가 없는 기기에서는 선택 창을 열지 않는다', async () => {
    const off = await setup()
    off.setFlags(`{"disabled":["${PROFILE_ID}"]}`)
    await off.services.profiles.refresh()
    expect(await off.capture.selectScreen(PROFILE_ID)).toBe('failed')
    expect(await off.capture.selectScreen('없는 프로필')).toBe('failed')
    const old = await setup('', { env: { navigator: { onLine: true, userAgent: 'x' }, addEventListener: () => {}, removeEventListener: () => {} } })
    expect(await old.capture.selectScreen(PROFILE_ID)).toBe('failed')
    expect([off.screen.opened, old.screen.opened]).toEqual([0, 0])
  })

  it('선택 창이 열린 사이에 그만두면 받은 화면을 바로 끈다', async () => {
    const { capture, screen, session } = await setup()
    const selecting = capture.selectScreen(PROFILE_ID)
    capture.stop()
    expect(await selecting).toBe('cancelled')
    expect(screen.stopped).toBe(1)
    expect(session().state).toBe('idle')
  })

  it('다른 화면을 다시 고르면 앞 화면을 끄고, 취소하면 앞 화면을 그대로 쓴다', async () => {
    const { capture, share, screen, session, show } = await setup()
    await share('BPP')
    screen.refuse = new DOMException('denied', 'NotAllowedError')
    expect(await capture.selectScreen(PROFILE_ID)).toBe('cancelled')
    expect(screen.stopped).toBe(0)
    show('BPPB')
    expect(session().candidates).toEqual([winnersOf('BPPB')])
    await share('B')
    expect(screen.stopped).toBe(1)
    expect(session().preview).toEqual({ id: 'stream-3' })
  })
})

describe('영역 맞추기', () => {
  it('영역을 바꾸면 바로 다시 읽고 바꾸기 전에 읽은 값은 버린다', async () => {
    const { capture, share, screen, session, show } = await setup()
    await share('BPP')
    const moved = { ...LOCATED, x: 0.3 }
    const before = screen.target().turn
    capture.setRegion(moved)
    expect(session().region).toEqual(moved)
    expect(screen.target()).toMatchObject({ region: moved })
    expect(screen.target().turn).toBeGreaterThan(before)
    show('BPPB', 0.5)
    expect(session().candidates).toEqual([winnersOf('BPPB')])
  })

  it('다시 찾으면 영역을 옮기고 찾지 못하면 그대로 둔다', async () => {
    const { capture, share, screen, session } = await setup()
    await share('BPP')
    capture.setRegion({ ...LOCATED, x: 0.1 })
    screen.located = null
    expect(await capture.locate()).toBe(false)
    expect(session().region?.x).toBe(0.1)
    screen.located = LOCATED
    expect(await capture.locate()).toBe(true)
    expect(session().region).toEqual(LOCATED)
  })

  it('공유하는 창의 크기가 바뀌면 로드 판을 다시 찾는다', async () => {
    const { capture, share, show, screen, session } = await setup()
    await share('BPP')
    const moved = { ...LOCATED, y: 0.5 }
    screen.size = { width: 1200, height: 900 }
    screen.located = moved
    show('BPP', 0.5)
    await until(() => session().region?.y === 0.5)
    expect(session()).toMatchObject({ state: 'calibrating', sourceSize: screen.size })
    // 결과를 확인하는 중에도 다시 찾고, 찾지 못하면 그대로 둔다.
    capture.confirmRegion()
    screen.size = { width: 1000, height: 900 }
    screen.located = null
    show('BPP', 2)
    expect(session()).toMatchObject({ state: 'syncing', region: moved, sourceSize: screen.size })
  })

  it('검은 화면이 이어지면 알리고 결과 확인으로 넘어가지 않는다', async () => {
    const { capture, screen, session, services } = await setup()
    await capture.selectScreen(PROFILE_ID)
    screen.frame(null, true)
    expect(session().isBlack).toBe(false)
    screen.frame(null, true)
    screen.frame(null, true)
    expect(session()).toMatchObject({ state: 'calibrating', isBlack: true })
    capture.confirmRegion()
    expect(session().state).toBe('calibrating')
    expect(services.calibrations.getSnapshot()).toEqual([])
    screen.frame(boardOf('B'))
    expect(session().isBlack).toBe(false)
  })

  it('확인한 영역을 저장하고, 다음에는 결과 확인부터 시작한다', async () => {
    const { capture, share, session, services, show, screen } = await setup()
    await share('BPP')
    capture.confirmRegion()
    expect(session().state).toBe('syncing')
    expect(services.calibrations.getSnapshot()).toMatchObject([{ profileId: PROFILE_ID, region: LOCATED, sourceSize: screen.size }])
    capture.stop()
    await share('BPP')
    expect(session()).toMatchObject({ state: 'syncing', region: LOCATED })
    // 다시 찾지 못해도 저장된 자리를 쓴다.
    capture.stop()
    screen.located = null
    await share('BPP')
    show('BPP')
    expect(session()).toMatchObject({ state: 'syncing', region: LOCATED, candidates: [winnersOf('BPP')] })
  })

  it('영역을 지웠거나 화면 비율이 다르면 다시 맞춘다', async () => {
    const { capture, share, session, services, screen } = await setup()
    await share('BPP')
    capture.confirmRegion()
    capture.stop()
    screen.size = { width: 900, height: 1600 }
    await share('BPP')
    expect(session().state).toBe('calibrating')
    capture.stop()
    screen.size = { width: 1600, height: 900 }
    await services.calibrations.remove(services.calibrations.getSnapshot()[0]!.id)
    await share('BPP')
    expect(session().state).toBe('calibrating')
  })
})

describe('결과 확인', () => {
  it('슈 중간에 연결하면 모두 보여 주고, 시작한 뒤에만 같은 순서로 기록한다', async () => {
    const { capture, share, show, session, record, rounds, recorder } = await setup()
    await share(SAMPLE)
    capture.confirmRegion()
    show(SAMPLE)
    expect(session()).toMatchObject({ state: 'syncing', candidates: [winnersOf(SAMPLE)], relation: 'continues' })
    expect(record()).toBe('')
    expect(await capture.confirmBoard(winnersOf(SAMPLE), 'continue')).toBeNull()
    expect(record()).toBe(SAMPLE)
    expect(new Set(rounds().map((round) => round.source))).toEqual(new Set(['auto']))
    expect(session()).toMatchObject({ state: 'tracking', candidates: [], diff: [] })
    recorder.dispatch({ type: 'undo' })
    expect(record()).toBe('')
  })

  it('자동 기록을 시작하면 미리보기를 놓고 장면을 남겨 두지 않는다', async () => {
    const { track, session, screen } = await setup()
    await track('BPP')
    expect(session().preview).toBeUndefined()
    expect(session().board).toBeUndefined()
    expect(screen.target().keepsFrame).toBe(false)
  })

  it('현재 슈와 이어지면 모자란 판만 더한다', async () => {
    const { track, rounds, record } = await setup('BPP')
    const before = rounds().map((round) => round.id)
    await track('BPPBB')
    expect(record()).toBe('BPPBB')
    expect(rounds().slice(0, 3).map((round) => round.id)).toEqual(before)
    expect(rounds().map((round) => round.source)).toEqual(['manual', 'manual', 'manual', 'auto', 'auto'])
  })

  it('현재 슈와 다르면 고를 때까지 바꾸지 않고, 새 슈로 시작하면 이전 슈를 남긴다', async () => {
    const { capture, share, show, session, record, services, ready } = await setup('PPP')
    const undos: Array<() => Promise<void>> = []
    capture.onNewShoe((undo) => undos.push(undo))
    await share('BPPB')
    capture.confirmRegion()
    show('BPPB', 3)
    expect(session()).toMatchObject({ relation: 'differs', candidates: [winnersOf('BPPB')] })
    expect(record()).toBe('PPP')
    expect(await capture.confirmBoard(winnersOf('BPPB'), 'new-shoe')).toBeNull()
    expect(record()).toBe('BPPB')
    await services.recorder.retrySave()
    expect((await services.shoes.list()).map((shoe) => [shoe.status, codeOf(shoe.rounds)])).toEqual([['active', 'BPPB'], ['closed', 'PPP']])
    await undos[0]?.()
    await ready()
    expect(record()).toBe('PPP')
  })

  it('현재 슈를 바꾸면 한 번에 되돌릴 수 있다', async () => {
    const { capture, share, show, record, recorder, session } = await setup('PPP')
    await share('BPPB')
    capture.confirmRegion()
    show('BPPB')
    expect(await capture.confirmBoard(winnersOf('BPPB'), 'replace')).toBeNull()
    expect(record()).toBe('BPPB')
    expect(session().state).toBe('tracking')
    recorder.dispatch({ type: 'undo' })
    expect(record()).toBe('PPP')
  })

  it('저장하지 못하면 새 슈로 바꾸지 않고 이유를 알린다', async () => {
    const { capture, share, show, record, session } = await setup('', { indexedDB: null })
    await share('BPPB')
    capture.confirmRegion()
    show('BPPB')
    // 0판이면 지금 슈를 그대로 쓰므로 성공한다.
    expect(await capture.confirmBoard(winnersOf('BPPB'), 'new-shoe')).toBeNull()
    capture.adjustRegion()
    capture.confirmRegion()
    show('PP')
    expect(await capture.confirmBoard(winnersOf('PP'), 'new-shoe')).toEqual({ reason: 'save-failed' })
    expect(record()).toBe('BPPB')
    expect(session().state).toBe('syncing')
  })

  it('한 장만 다르게 읽히면 확인하던 결과를 바꾸지 않는다', async () => {
    const { capture, share, show, session } = await setup()
    await share('BPPB')
    capture.confirmRegion()
    show('BPPB')
    show({ ...boardOf('BPPB'), counts: null }, 1)
    expect(session()).toMatchObject({ candidates: [winnersOf('BPPB')] })
    expect(session().problem).toBeUndefined()
    show({ ...boardOf('BPPB'), counts: null }, 1.5)
    expect(session()).toMatchObject({ candidates: [], problem: 'unreadable' })
    show('BPPBP')
    expect(session()).toMatchObject({ candidates: [winnersOf('BPPBP')] })
    expect(session().problem).toBeUndefined()
  })

  it('고친 칸은 다음 장면에도 남고 그 판의 입력 방식은 확인됨이다', async () => {
    const { capture, share, show, session, rounds } = await setup()
    await share('BPPB')
    capture.confirmRegion()
    show('BPPB')
    capture.correctCell({ col: 1, row: 1, winner: 'player', tieMark: false, playerPair: true, bankerPair: false })
    expect(session().board?.cells.find((cell) => cell.col === 1 && cell.row === 1)).toMatchObject({ playerPair: true, confidence: 1 })
    show('BPPBP')
    expect(await capture.confirmBoard(session().candidates[0]!, 'continue')).toBeNull()
    expect(rounds().map((round) => [round.playerPair, round.source])).toEqual([
      [false, 'auto'], [false, 'auto'], [true, 'confirmed'], [false, 'auto'], [false, 'auto'],
    ])
  })

  it('잘못 읽은 승패를 고치면 순서를 찾고, 시작한 뒤에도 같은 오독 때문에 멈추지 않는다', async () => {
    const { capture, share, show, session, record } = await setup()
    // 두 번째 칸의 타이 표시를 못 읽는 화면
    const misread = (code: string) => {
      const board = boardOf(code)
      return { ...board, cells: board.cells.map((cell) => (cell.col === 1 ? { ...cell, tieMark: false } : cell)) }
    }
    await share('')
    capture.confirmRegion()
    show(misread('BPTB'))
    expect(session()).toMatchObject({ candidates: [], problem: 'no-match' })
    capture.correctCell({ col: 1, row: 0, winner: 'player', tieMark: true, playerPair: false, bankerPair: false })
    expect(session().candidates).toEqual([winnersOf('BPTB')])
    expect(await capture.confirmBoard(winnersOf('BPTB'), 'continue')).toBeNull()
    show(misread('BPTB'), 10)
    show(misread('BPTBP'))
    expect(session().state).toBe('tracking')
    expect(record()).toBe('BPTBP')
  })
})

describe('자동 기록', () => {
  it('새 판이 세 장 이어지면 자동으로 더하고 되돌리기는 한 번에 된다', async () => {
    const { track, show, record, rounds, recorder } = await setup()
    await track('BP')
    show('BPPT', 1)
    expect(record()).toBe('BP')
    show('BPPT', 0.5)
    expect(record()).toBe('BPPT')
    expect(rounds().at(-1)?.source).toBe('auto')
    recorder.dispatch({ type: 'undo' })
    expect(record()).toBe('BP')
  })

  it('사용자가 먼저 입력한 판은 다시 더하지 않는다', async () => {
    const { track, show, record, recorder, session } = await setup()
    await track('BP')
    recorder.record(input('player'))
    show('BP', 3)
    show('BPP', 3)
    expect(record()).toBe('BPP')
    expect(session().state).toBe('tracking')
  })

  it('자동 기록 중에는 바뀐 것이 없으면 알리지 않는다', async () => {
    const { track, show, capture } = await setup()
    await track('BP')
    const listener = vi.fn()
    capture.subscribe(listener)
    show('BP', 20)
    expect(listener).not.toHaveBeenCalled()
  })

  it('화면이 5초 넘게 비면 새 슈를 시작하고 되돌릴 수 있다', async () => {
    const { track, show, record, ready, capture, session } = await setup()
    const undos: Array<() => Promise<void>> = []
    capture.onNewShoe((undo) => undos.push(undo))
    await track('BPPB')
    show('', 4)
    expect(record()).toBe('BPPB')
    show('', 2.5)
    await ready()
    expect(record()).toBe('')
    expect(undos).toHaveLength(1)
    show('', 10)
    expect(undos).toHaveLength(1)

    // 되돌린 뒤에는 화면이 비어 있어도 다시 시작하지 않는다.
    await undos[0]?.()
    await ready()
    expect(record()).toBe('BPPB')
    show('', 20)
    await ready()
    expect(record()).toBe('BPPB')
    expect(undos).toHaveLength(1)
    // 새 판이 나오면 어느 슈인지 묻는다.
    show('P', 8)
    expect(session().state).toBe('hold')
    expect(record()).toBe('BPPB')
  })

  it('새 슈의 첫 판부터 이어서 기록한다', async () => {
    const { track, show, record, ready } = await setup()
    await track('BPPB')
    show('', 6)
    await ready()
    show('P')
    show('PB')
    expect(record()).toBe('PB')
  })
})

describe('확인 요청', () => {
  const WRONG = 'BPBBPB'

  it('화면과 달라지면 멈추고 다른 판만 알린다. 새 판이 나와도 더하지 않는다', async () => {
    const { track, show, session, record } = await setup()
    await track('BPPBPB')
    // 같은 결과가 세 장 이어진 뒤 5초를 더 지켜본다.
    show(WRONG, 6)
    expect(session().state).toBe('tracking')
    show(WRONG, 1)
    expect(session()).toMatchObject({ state: 'hold', holdReason: 'mismatch', candidates: [winnersOf(WRONG)], shouldRealign: false })
    expect(session().diff.map((one) => [one.index, one.onScreen?.winner, one.inLedger?.winner])).toEqual([[2, 'banker', 'player']])
    show(`${WRONG}P`, 5)
    expect(record()).toBe('BPPBPB')
  })

  it('화면대로 고치면 다른 판만 바꾸고 이어 간다. 되돌리기는 한 번에 된다', async () => {
    const { track, show, session, record, rounds, capture, recorder } = await setup()
    await track('BPPBPB')
    const before = rounds()
    show(WRONG, 7)
    expect(await capture.resolveHold({ type: 'use-screen', winners: session().candidates[0]! })).toBeNull()
    expect(session()).toMatchObject({ state: 'tracking', candidates: [], diff: [] })
    expect(session().holdReason).toBeUndefined()
    expect(record()).toBe(WRONG)
    expect(rounds().map((round) => round.id)).toEqual(before.map((round) => round.id))
    expect(rounds().map((round) => round.source)).toEqual(['auto', 'auto', 'confirmed', 'auto', 'auto', 'auto'])
    recorder.dispatch({ type: 'undo' })
    expect(rounds()).toEqual(before)
    recorder.dispatch({ type: 'edit', roundId: before[2]!.id, patch: { winner: 'banker' } })
    show(`${WRONG}T`)
    expect(record()).toBe(`${WRONG}T`)
  })

  it('화면의 판이 더 많거나 적어도 화면대로 맞춘다', async () => {
    const { track, show, session, record, capture } = await setup()
    await track('BPPBPB')
    show('BPPBPBPPBB')
    expect(session()).toMatchObject({ state: 'hold', holdReason: 'gap-too-large' })
    expect(session().diff.map((one) => one.index)).toEqual([6, 7, 8, 9])
    expect(await capture.resolveHold({ type: 'use-screen', winners: session().candidates[0]! })).toBeNull()
    expect(record()).toBe('BPPBPBPPBB')
    show('BPP', 8)
    expect(session().state).toBe('hold')
    expect(await capture.resolveHold({ type: 'use-screen', winners: session().candidates[0]! })).toBeNull()
    expect(record()).toBe('BPP')
  })

  it('내 기록을 유지했는데 다시 다르면 영역을 다시 맞추라고 권한다', async () => {
    const { track, show, session, record, capture } = await setup()
    await track('BPPBPB')
    show(WRONG, 7)
    expect(await capture.resolveHold({ type: 'keep-mine' })).toBeNull()
    expect(session()).toMatchObject({ state: 'tracking', diff: [] })
    show(WRONG, 8)
    expect(session()).toMatchObject({ state: 'hold', shouldRealign: true })
    expect(record()).toBe('BPPBPB')
    // 화면과 다시 같아지면 권하지 않는다.
    show('BPPBPB')
    expect(session()).toMatchObject({ state: 'tracking', shouldRealign: false })
    show(WRONG, 8)
    expect(session()).toMatchObject({ state: 'hold', shouldRealign: false })
  })

  it('직접 고쳐서 화면과 같아지면 스스로 이어 간다', async () => {
    const { track, show, session, rounds, recorder } = await setup()
    await track('BPPBPB')
    show(WRONG, 7)
    recorder.dispatch({ type: 'edit', roundId: rounds()[2]!.id, patch: { winner: 'banker' } })
    show(WRONG)
    expect(session()).toMatchObject({ state: 'tracking', diff: [] })
  })

  it('새 슈로 계속하면 이전 슈를 닫고 화면의 판을 옮긴다', async () => {
    const { track, show, session, record, capture, services, ready } = await setup()
    const undos: Array<() => Promise<void>> = []
    capture.onNewShoe((undo) => undos.push(undo))
    await track('BPPBPB')
    show('PP', 8)
    expect(await capture.resolveHold({ type: 'new-shoe', winners: session().candidates[0]! })).toBeNull()
    expect(session().state).toBe('tracking')
    expect(record()).toBe('PP')
    await services.recorder.retrySave()
    expect((await services.shoes.list()).map((shoe) => codeOf(shoe.rounds))).toEqual(['PP', 'BPPBPB'])
    await undos[0]?.()
    await ready()
    expect(record()).toBe('BPPBPB')
  })

  it('영역을 다시 맞추면 결과 확인부터 다시 한다', async () => {
    const { track, show, session, capture, record } = await setup()
    await track('BPPBPB')
    show(WRONG, 7)
    capture.adjustRegion()
    expect(session()).toMatchObject({ state: 'calibrating', region: LOCATED, preview: { id: 'stream-1' }, diff: [] })
    expect(session().holdReason).toBeUndefined()
    show('BPPBPBP', 5)
    expect(record()).toBe('BPPBPB')
    capture.confirmRegion()
    show('BPPBPBP')
    expect(session()).toMatchObject({ state: 'syncing', relation: 'continues' })
    expect(await capture.confirmBoard(session().candidates[0]!, 'continue')).toBeNull()
    expect(record()).toBe('BPPBPBP')
  })
})

describe('화면을 읽지 못할 때', () => {
  const hidden = { ...boardOf('BPP'), counts: null }

  it('30초 동안 읽지 못하면 확인을 요청하고, 다시 읽히면 스스로 이어 간다', async () => {
    const { track, show, session, screen, clock } = await setup()
    screen.located = null
    await track('BPP')
    const seenAt = clock.t
    show(hidden, 29)
    expect(session().state).toBe('tracking')
    show(null, 2)
    expect(session()).toMatchObject({ state: 'hold', holdReason: 'low-confidence', candidates: [], diff: [], lastSeenAt: seenAt })
    show('BPP')
    expect(session().state).toBe('tracking')
  })

  it('화면이 움직여 읽지 못하면 로드 판을 다시 찾는다', async () => {
    const { track, show, session, screen, record } = await setup()
    await track('BPP')
    const moved = { ...LOCATED, y: 0.4 }
    screen.located = moved
    const searches = screen.searches
    show('BPP', 5)
    expect(screen.searches).toBe(searches)
    show(hidden, 4)
    await until(() => session().region?.y === 0.4)
    expect(screen.target()).toMatchObject({ region: moved, keepsFrame: false })
    show('BPPB')
    expect(record()).toBe('BPPB')
  })
})

describe('끝내기', () => {
  it('공유가 끝나면 연결 끊김이 되고 화면을 놓는다. 수동 입력은 계속된다', async () => {
    const { track, screen, session, recorder, record, show, share } = await setup()
    await track('BPP')
    screen.end('user')
    expect(session()).toMatchObject({ state: 'lost', lostReason: 'user', candidates: [], diff: [] })
    expect(session().preview).toBeUndefined()
    expect(screen.stopped).toBe(1)
    show('BPPBBB', 5)
    expect(record()).toBe('BPP')
    expect(recorder.record(input('tie'))).toBeNull()
    // 다시 연결하면 끊긴 동안의 판을 이어서 가져온다.
    await share('BPPTB')
    expect(session()).toMatchObject({ state: 'syncing' })
    show('BPPTB')
    expect(session()).toMatchObject({ relation: 'continues', candidates: [winnersOf('BPPTB')] })
  })

  it('사용자가 끄면 수동 입력으로 돌아간다', async () => {
    const { track, screen, session, capture } = await setup()
    await track('BPP')
    capture.stop()
    capture.stop()
    expect(session().state).toBe('idle')
    expect(screen.stopped).toBe(1)
  })

  it('다른 탭이 기록 권한을 가져가면 화면을 놓는다', async () => {
    const { track, session, options, screen } = await setup()
    await track('BPP')
    const other = await createServices({ ...options, openScreen: createFakeScreen().open })
    await other.device.claimWriter()
    await until(() => session().state === 'lost')
    expect(session().lostReason).toBe('not-writer')
    expect(screen.stopped).toBe(1)
  })

  it('실행 중에 프로필이 꺼지면 자동 기록을 멈추고 수동 입력으로 돌린다', async () => {
    const { track, session, setFlags, show, record, screen, recorder } = await setup()
    await track('BPP')
    setFlags(`{"disabled":["${PROFILE_ID}"]}`)
    // 기록하는 동안 몇 분마다 스스로 확인한다.
    show('BPP', 400)
    await until(() => session().state === 'lost')
    expect(session().lostReason).toBe('profile-off')
    expect(screen.stopped).toBe(1)
    show('BPPB', 5)
    expect(record()).toBe('BPP')
    expect(recorder.record(input('banker'))).toBeNull()
  })

  it('앱을 닫으면 화면을 놓는다', async () => {
    const { track, services, screen } = await setup()
    await track('BPP')
    services.dispose()
    expect(screen.stopped).toBe(1)
  })
})
