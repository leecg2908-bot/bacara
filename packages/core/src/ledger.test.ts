import { describe, expect, test } from 'vitest'
import { applyLedger, createLedger, MAX_ROUNDS, UNDO_LIMIT } from './ledger.ts'
import type { LedgerError, LedgerState } from './ledger.ts'
import type { LedgerCommand, Round, Winner } from './types.ts'

function round(id: string, over: Partial<Round> = {}): Round {
  return { id, winner: 'banker', playerPair: false, bankerPair: false, source: 'manual', recordedAt: 1000, ...over }
}

function many(count: number, prefix = 'r'): Round[] {
  return Array.from({ length: count }, (_, i) => round(`${prefix}${i}`))
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

/** 성공해야 하는 명령. 입력을 얼려서 변경하면 예외가 나게 한다. */
function ok(state: LedgerState, command: LedgerCommand): LedgerState {
  const result = applyLedger(deepFreeze(state), deepFreeze(command))
  if (!result.ok) throw new Error(`실패: ${JSON.stringify(result.error)}`)
  return result.state
}

/** 실패해야 하는 명령. 상태가 그대로인지도 확인한다. */
function fail(state: LedgerState, command: LedgerCommand): LedgerError {
  const before = structuredClone(state)
  const result = applyLedger(deepFreeze(state), deepFreeze(command))
  expect(state).toEqual(before)
  if (result.ok) throw new Error('성공하면 안 되는 명령이 성공함')
  return result.error
}

const ids = (state: LedgerState) => state.rounds.map((r) => r.id)
const abc = () => createLedger([round('a'), round('b'), round('c')])

describe('createLedger', () => {
  test('인자가 없으면 빈 상태', () => {
    expect(createLedger()).toEqual({ rounds: [], history: [] })
  })

  test('받은 배열과 판, 카드 배열을 복사한다', () => {
    const cards = [4, 1, 5, 2]
    const input = [round('a', { winner: 'player', cards })]
    const state = createLedger(input)
    input[0]!.winner = 'tie'
    cards[0] = 9
    input.push(round('b'))
    expect(state.rounds).toEqual([round('a', { winner: 'player', cards: [4, 1, 5, 2] })])
  })
})

describe('append', () => {
  test('뒤에 순서대로 붙이고 한 번에 되돌린다', () => {
    const state = ok(abc(), { type: 'append', rounds: [round('d', { source: 'auto' }), round('e')] })
    expect(ids(state)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(ids(ok(state, { type: 'undo' }))).toEqual(['a', 'b', 'c'])
  })

  test('빈 append는 되돌리기 기록을 쌓지 않는다', () => {
    const state = abc()
    expect(ok(state, { type: 'append', rounds: [] })).toBe(state)
  })

  test.each([
    ['기존 판과 중복', [round('d'), round('a')], 'a'],
    ['명령 안에서 중복', [round('d'), round('d')], 'd'],
  ])('%s은 전부 거절', (_, rounds, roundId) => {
    expect(fail(abc(), { type: 'append', rounds })).toEqual({ reason: 'duplicate-id', roundId })
  })

  test('명령의 판을 나중에 바꿔도 상태는 그대로', () => {
    const added = round('a')
    const result = applyLedger(createLedger(), { type: 'append', rounds: [added] })
    added.winner = 'tie'
    expect(result.ok && result.state.rounds[0]?.winner).toBe('banker')
  })
})

describe('edit', () => {
  test('지정한 값만 바꾸고 recordedAt은 그대로 둔다', () => {
    const state = createLedger([round('a', { source: 'auto' }), round('b')])
    const next = ok(state, { type: 'edit', roundId: 'a', patch: { winner: 'player', bankerPair: true } })
    expect(next.rounds).toEqual([round('a', { source: 'confirmed', winner: 'player', bankerPair: true }), round('b')])
    expect(ok(next, { type: 'undo' }).rounds).toEqual(state.rounds)
  })

  test.each<[string, Extract<LedgerCommand, { type: 'edit' }>['patch']]>([
    ['같은 값', { winner: 'banker', playerPair: false }],
    ['빈 patch', {}],
    ['undefined 값', { winner: undefined }],
  ])('%s은 되돌리기 기록을 쌓지 않는다', (_, patch) => {
    const state = abc()
    expect(ok(state, { type: 'edit', roundId: 'a', patch })).toBe(state)
  })

  test('patch에 섞인 다른 필드는 무시한다', () => {
    const patch = { winner: 'tie', id: 'z', source: 'confirmed' } as { winner: Winner }
    const next = ok(abc(), { type: 'edit', roundId: 'a', patch })
    expect(next.rounds[0]).toEqual(round('a', { winner: 'tie' }))
  })

  test('승자를 고치거나 카드와 모순되는 페어를 켜면 옛 카드를 지우고, 되돌리면 카드도 돌아온다', () => {
    const initial = createLedger([round('a', { winner: 'player', cards: [4, 1, 5, 2], source: 'auto' })])
    const changedWinner = ok(initial, { type: 'edit', roundId: 'a', patch: { winner: 'banker' } })
    expect(changedWinner.rounds[0]?.cards).toBeUndefined()
    expect(ok(changedWinner, { type: 'undo' }).rounds[0]?.cards).toEqual([4, 1, 5, 2])

    const impossiblePair = ok(initial, { type: 'edit', roundId: 'a', patch: { playerPair: true } })
    expect(impossiblePair.rounds[0]?.cards).toBeUndefined()

    const possibleZeroPair = createLedger([round('b', { winner: 'player', cards: [0, 1, 0, 1], source: 'confirmed' })])
    const keptCards = ok(possibleZeroPair, { type: 'edit', roundId: 'b', patch: { playerPair: true } })
    expect(keptCards.rounds[0]?.cards).toEqual([0, 1, 0, 1])
  })

  test('없는 roundId', () => {
    const error = fail(abc(), { type: 'edit', roundId: 'x', patch: { winner: 'tie' } })
    expect(error).toEqual({ reason: 'round-not-found', roundId: 'x' })
  })
})

describe('insert', () => {
  test('지정한 판 앞에 넣는다', () => {
    const next = ok(abc(), { type: 'insert', beforeId: 'b', round: round('n') })
    expect(ids(next)).toEqual(['a', 'n', 'b', 'c'])
    expect(ids(ok(next, { type: 'undo' }))).toEqual(['a', 'b', 'c'])
  })

  test('없는 beforeId', () => {
    const error = fail(abc(), { type: 'insert', beforeId: 'x', round: round('n') })
    expect(error).toEqual({ reason: 'round-not-found', roundId: 'x' })
  })

  test('ID 중복', () => {
    const error = fail(abc(), { type: 'insert', beforeId: 'b', round: round('c') })
    expect(error).toEqual({ reason: 'duplicate-id', roundId: 'c' })
  })
})

describe('remove', () => {
  test('지정한 판을 지운다', () => {
    const next = ok(abc(), { type: 'remove', roundId: 'b' })
    expect(ids(next)).toEqual(['a', 'c'])
    expect(ids(ok(next, { type: 'undo' }))).toEqual(['a', 'b', 'c'])
  })

  test('승자를 고치거나 카드와 모순되는 페어를 켜면 옛 카드를 지우고, 되돌리면 카드도 돌아온다', () => {
    const initial = createLedger([round('a', { winner: 'player', cards: [4, 1, 5, 2], source: 'auto' })])
    const changedWinner = ok(initial, { type: 'edit', roundId: 'a', patch: { winner: 'banker' } })
    expect(changedWinner.rounds[0]?.cards).toBeUndefined()
    expect(ok(changedWinner, { type: 'undo' }).rounds[0]?.cards).toEqual([4, 1, 5, 2])

    const impossiblePair = ok(initial, { type: 'edit', roundId: 'a', patch: { playerPair: true } })
    expect(impossiblePair.rounds[0]?.cards).toBeUndefined()

    const possibleZeroPair = createLedger([round('b', { winner: 'player', cards: [0, 1, 0, 1], source: 'confirmed' })])
    const keptCards = ok(possibleZeroPair, { type: 'edit', roundId: 'b', patch: { playerPair: true } })
    expect(keptCards.rounds[0]?.cards).toEqual([0, 1, 0, 1])
  })

  test('없는 roundId', () => {
    expect(fail(abc(), { type: 'remove', roundId: 'x' })).toEqual({ reason: 'round-not-found', roundId: 'x' })
  })
})

describe('replaceAll', () => {
  test('전체를 바꾸고 한 번에 되돌린다. 기존 ID는 다시 써도 된다', () => {
    const next = ok(abc(), { type: 'replaceAll', rounds: [round('c'), round('d')] })
    expect(ids(next)).toEqual(['c', 'd'])
    expect(ids(ok(next, { type: 'undo' }))).toEqual(['a', 'b', 'c'])
  })

  test('빈 목록으로 바꿀 수 있다', () => {
    expect(ok(abc(), { type: 'replaceAll', rounds: [] }).rounds).toEqual([])
  })

  test('내용이 같으면 되돌리기 기록을 쌓지 않는다', () => {
    const state = abc()
    expect(ok(state, { type: 'replaceAll', rounds: [round('a'), round('b'), round('c')] })).toBe(state)
  })

  test.each<Partial<Round>>([
    { winner: 'tie' },
    { playerPair: true },
    { bankerPair: true },
    { source: 'confirmed' },
    { recordedAt: 2000 },
    { id: 'z' },
  ])('필드 하나(%o)만 달라도 변경이다', (over) => {
    const next = ok(createLedger([round('a')]), { type: 'replaceAll', rounds: [round('a', over)] })
    expect(next.history).toHaveLength(1)
  })

  test('ID 중복', () => {
    const error = fail(abc(), { type: 'replaceAll', rounds: [round('d'), round('d')] })
    expect(error).toEqual({ reason: 'duplicate-id', roundId: 'd' })
  })
})

describe('200판 제한', () => {
  const full = () => createLedger(many(MAX_ROUNDS))
  const limit = { reason: 'round-limit-exceeded', limit: 200 }

  test('200번째 판까지는 받는다', () => {
    const state = ok(createLedger(many(199)), { type: 'append', rounds: [round('last')] })
    expect(state.rounds).toHaveLength(200)
    expect(ok(createLedger(), { type: 'replaceAll', rounds: many(200) }).rounds).toHaveLength(200)
  })

  test.each<[string, () => LedgerState, LedgerCommand]>([
    ['append', full, { type: 'append', rounds: [round('n')] }],
    ['일부만 넘치는 append', () => createLedger(many(199)), { type: 'append', rounds: [round('n'), round('m')] }],
    ['insert', full, { type: 'insert', beforeId: 'r0', round: round('n') }],
    ['replaceAll', () => createLedger(), { type: 'replaceAll', rounds: many(201) }],
  ])('201번째 판은 거절: %s', (_, make, command) => {
    expect(fail(make(), command)).toEqual(limit)
  })

  test('가득 차도 수정과 삭제는 된다', () => {
    expect(ok(full(), { type: 'edit', roundId: 'r0', patch: { winner: 'tie' } }).rounds).toHaveLength(200)
    expect(ok(full(), { type: 'remove', roundId: 'r0' }).rounds).toHaveLength(199)
  })
})

describe('undo', () => {
  test('되돌릴 것이 없으면 실패', () => {
    expect(fail(abc(), { type: 'undo' })).toEqual({ reason: 'nothing-to-undo' })
  })

  test('여러 번 되돌린다', () => {
    let state = ok(abc(), { type: 'remove', roundId: 'a' })
    state = ok(state, { type: 'append', rounds: [round('d')] })
    state = ok(state, { type: 'undo' })
    expect(ids(state)).toEqual(['b', 'c'])
    state = ok(state, { type: 'undo' })
    expect(state).toEqual(abc())
  })

  test('기록은 상한까지만 남고 오래된 것부터 버린다', () => {
    const states = [createLedger([round('a')])]
    for (let i = 1; i <= UNDO_LIMIT + 3; i++) {
      states.push(ok(states.at(-1)!, { type: 'edit', roundId: 'a', patch: { winner: i % 2 ? 'tie' : 'banker' } }))
    }
    let state = states.at(-1)!
    expect(state.history).toHaveLength(UNDO_LIMIT)
    // 방금 바꾼 것부터 하나씩 돌아오고, 맨 처음 세 번은 되돌리지 못한다.
    for (const previous of states.slice(3, -1).reverse()) {
      state = ok(state, { type: 'undo' })
      expect(state.rounds).toEqual(previous.rounds)
    }
    expect(fail(state, { type: 'undo' })).toEqual({ reason: 'nothing-to-undo' })
    expect(UNDO_LIMIT).toBeGreaterThanOrEqual(MAX_ROUNDS)
  })
})

/** mulberry32 */
function random(seed: number): (n: number) => number {
  let a = seed
  return (n) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
  }
}

/** 일부러 실패하거나 아무것도 바꾸지 않는 명령도 섞는다. */
function randomCommand(next: (n: number) => number, rounds: readonly Round[], newId: () => string): LedgerCommand {
  const winners: Winner[] = ['banker', 'player', 'tie']
  const make = (): Round =>
    round(next(20) === 0 && rounds[0] ? rounds[0].id : newId(), {
      winner: winners[next(3)]!,
      playerPair: next(2) === 0,
      bankerPair: next(2) === 0,
      source: next(2) === 0 ? 'auto' : 'manual',
    })
  const pick = () => (next(10) === 0 ? 'missing' : (rounds[next(rounds.length)]?.id ?? 'missing'))
  switch (next(12)) {
    case 0:
    case 1:
    case 2:
      return { type: 'append', rounds: Array.from({ length: next(4) }, make) }
    case 3:
    case 4:
      return { type: 'edit', roundId: pick(), patch: { winner: winners[next(3)]! } }
    case 5:
    case 6:
      return { type: 'insert', beforeId: pick(), round: make() }
    case 7:
    case 8:
      return { type: 'remove', roundId: pick() }
    case 9:
      return { type: 'replaceAll', rounds: next(3) === 0 ? rounds.map((r) => ({ ...r })) : Array.from({ length: next(8) }, make) }
    default:
      return { type: 'undo' }
  }
}

describe('무작위 100번 적용 후 전부 되돌리기', () => {
  const cases = Array.from({ length: 30 }, (_, i) => ({ seed: i + 1, size: [0, 20, 198][i % 3]! }))

  test.each(cases)('시드 $seed, 시작 $size판', ({ seed, size }) => {
    const next = random(seed)
    let count = 0
    const newId = () => `n${count++}`
    const initial = createLedger(many(size))
    const log: LedgerCommand[] = []
    const context = () => `seed=${seed} size=${size} commands=${JSON.stringify(log)}`

    try {
      let state = initial
      for (let i = 0; i < 100; i++) {
        const command = randomCommand(next, state.rounds, newId)
        log.push(command)
        const result = applyLedger(deepFreeze(state), deepFreeze(command))
        if (!result.ok) continue
        state = result.state
        expect(state.rounds.length).toBeLessThanOrEqual(MAX_ROUNDS)
        expect(new Set(ids(state)).size).toBe(state.rounds.length)
      }
      while (state.history.length > 0) {
        const before = state.rounds
        state = ok(state, { type: 'undo' })
        // 되돌릴 때마다 눈에 보이는 변화가 있어야 한다.
        expect(state.rounds).not.toEqual(before)
      }
      expect(state).toEqual(initial)
    } catch (error) {
      throw new Error(`${context()}\n${String(error)}`, { cause: error })
    }
  })
})

describe('고친 판의 입력 방식', () => {
  const edit = (source: Round['source'], winner: Winner) =>
    ok(createLedger([round('a', { source })]), { type: 'edit', roundId: 'a', patch: { winner } })

  test('자동 기록을 고치면 확인됨으로 바뀌고, 되돌리면 자동으로 돌아온다', () => {
    const edited = edit('auto', 'player')
    expect(edited.rounds[0]).toMatchObject({ winner: 'player', source: 'confirmed' })
    expect(ok(edited, { type: 'undo' }).rounds[0]).toMatchObject({ winner: 'banker', source: 'auto' })
  })

  test('수동과 확인됨은 그대로 둔다', () => {
    expect(edit('manual', 'player').rounds[0]?.source).toBe('manual')
    expect(edit('confirmed', 'player').rounds[0]?.source).toBe('confirmed')
  })

  test('같은 값으로 고치면 자동 기록으로 남는다', () => {
    expect(edit('auto', 'banker')).toMatchObject({ rounds: [{ source: 'auto' }], history: [] })
  })
})
