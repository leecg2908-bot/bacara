import { describe, expect, test } from 'vitest'
import {
  decodeRounds,
  decodeShoeExport,
  decodeSyncShoe,
  encodeRounds,
  MAX_SHOES,
  parseRoundsJson,
  parseShoeExport,
  shoesToCsv,
  shoesToJson,
  SYNC_FORMAT,
  toSyncShoe,
} from './shoeFormat.ts'
import type { Round, Shoe } from './types.ts'

const T0 = 1798006678290
const SHOE_A = '00000000-0000-4000-8000-00000000000a'
const SHOE_B = '00000000-0000-4000-8000-00000000000b'
const SHOE_C = '00000000-0000-4000-8000-00000000000c'

const round = (over: Partial<Round> = {}): Round => ({
  id: 'r1',
  winner: 'banker',
  playerPair: false,
  bankerPair: true,
  source: 'auto',
  recordedAt: T0,
  ...over,
})

const rounds: Round[] = [
  round(),
  round({ id: 'r2', winner: 'player', playerPair: true, bankerPair: false, source: 'manual', recordedAt: T0 + 1 }),
  round({ id: 'r3', winner: 'tie', source: 'confirmed', recordedAt: 0 }),
]

const shoe = (over: Partial<Shoe> = {}): Shoe => ({
  id: SHOE_A,
  title: '저녁 슈',
  status: 'closed',
  rounds,
  startedAt: T0,
  updatedAt: T0 + 5,
  revision: 3,
  schemaVersion: 1,
  ...over,
})

const many = (count: number, idLength = 64): Round[] =>
  Array.from({ length: count }, (_, i) =>
    round({ id: String(i).padStart(idLength, 'x'), recordedAt: 253402300799999 }),
  )

const wire = { id: 'r1', w: 'B', pp: 0, bp: 1, s: 'a', t: T0 }
const file = (...items: unknown[]) => ({ v: 1, rounds: items })

/** 구현과 따로 쓴 RFC 4180 판독기. */
function readCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      rows.push([...row, cell])
      row = []
      cell = ''
      i++
    } else cell += ch
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell])
  return rows
}

const titleCell = (title: string) => readCsv(shoesToCsv([shoe({ title, rounds: [round()] })]).slice(1))[1]?.[1]

describe('rounds_json', () => {
  test('DB 설계 4장의 형식으로 바꾼다', () => {
    expect(encodeRounds([round()])).toEqual(file(wire))
  })

  test('JSON 문자열을 거쳐도 그대로 되돌아온다', () => {
    const text = JSON.stringify(encodeRounds(rounds))
    expect(parseRoundsJson(text)).toEqual({ ok: true, value: rounds })
    expect(decodeRounds(JSON.parse(text))).toEqual({ ok: true, value: rounds })
  })

  test('빈 슈와 200판은 받고 201판은 거절한다', () => {
    expect(decodeRounds(file())).toEqual({ ok: true, value: [] })
    expect(decodeRounds(encodeRounds(many(200))).ok).toBe(true)
    expect(decodeRounds(encodeRounds(many(201)))).toEqual({ ok: false, error: { code: 'too-many-rounds' } })
  })

  test('카드가 있는 판은 c로 저장되고 그대로 돌아온다', () => {
    const withCards = [round({ cards: [4, 1, 5, 2] }), round({ id: 'r2', cards: [1, 3, 2, 4, 6, 5] })]
    const text = JSON.stringify(encodeRounds(withCards))
    expect(JSON.parse(text).rounds[0]).toEqual({ ...wire, c: [4, 1, 5, 2] })
    expect(parseRoundsJson(text)).toEqual({ ok: true, value: withCards })
    expect(encodeRounds([round()]).rounds[0]).not.toHaveProperty('c')
  })

  test('잘못된 c(장수, 값, 형식)를 거절한다', () => {
    for (const c of [[1, 2, 3], [1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 10], [1, 2, 3, 1.5], 'abcd', null]) {
      expect(decodeRounds(file({ ...wire, c }))).toEqual({ ok: false, error: { code: 'invalid-value', field: 'c', index: 0 } })
    }
  })

  test('카드가 모두 있는 가장 긴 200판도 DB의 65,536자를 넘지 않는다', () => {
    const full = many(200).map((entry) => ({ ...entry, cards: [9, 9, 9, 9, 9, 9] }))
    const text = JSON.stringify(encodeRounds(full))
    expect(text.length).toBeLessThanOrEqual(65536)
    expect(parseRoundsJson(text).ok).toBe(true)
  })

  test('가장 긴 200판도 DB의 65,536자를 넘지 않는다', () => {
    const text = JSON.stringify(encodeRounds(many(200)))
    expect(text.length).toBeLessThanOrEqual(65536)
    expect(parseRoundsJson(text).ok).toBe(true)
  })

  test('65,536자를 넘는 문자열과 JSON이 아닌 문자열을 거절한다', () => {
    const long = JSON.stringify(file()) + ' '.repeat(65536)
    expect(parseRoundsJson(long)).toEqual({ ok: false, error: { code: 'too-large' } })
    expect(parseRoundsJson('{"v":1,')).toEqual({ ok: false, error: { code: 'invalid-json' } })
  })

  const bad: Array<[string, unknown]> = [
    ['null', null],
    ['undefined', undefined],
    ['숫자', 1],
    ['문자열', JSON.stringify(file())],
    ['배열', [wire]],
    ['빈 객체', {}],
    ['버전 없음', { rounds: [] }],
    ['모르는 버전', { v: 2, rounds: [] }],
    ['문자열 버전', { v: '1', rounds: [] }],
    ['rounds 없음', { v: 1 }],
    ['배열이 아닌 rounds', { v: 1, rounds: { 0: wire, length: 1 } }],
    ['null rounds', { v: 1, rounds: null }],
    ['모르는 키', { v: 1, rounds: [], extra: 1 }],
    ['상속받은 값', Object.create(file()) as unknown],
    ['최상위 __proto__', JSON.parse('{"v":1,"rounds":[],"__proto__":{"a":1}}')],
    ['최상위 constructor', { v: 1, rounds: [], constructor: {} }],
    ['판의 __proto__', file(JSON.parse(`{"__proto__":{},${JSON.stringify(wire).slice(1)}`))],
    ['판의 prototype', file({ ...wire, prototype: 1 })],
    ['null 판', file(null)],
    ['배열 판', file([])],
    ['빈 칸이 있는 배열', { v: 1, rounds: new Array(1) }],
    ['빠진 키', file({ id: 'r1', w: 'B', pp: 0, bp: 1, s: 'a' })],
    ['ID 중복', file(wire, { ...wire, t: T0 + 1 })],
    ...(
      [
        ['id', ['', null, 1, 'x'.repeat(65), 'a b', 'a\u0000', '가', ['r1']]],
        ['w', ['b', 'banker', '', null, 'toString', '__proto__', ['B']]],
        ['pp', [2, -1, 0.5, true, '0', null, NaN]],
        ['bp', [2, false, '1', null]],
        ['s', ['manual', 'x', '', null, 'constructor']],
        ['t', [NaN, Infinity, -1, 1.5, '1', null, 253402300800000, 2 ** 53]],
      ] as const
    ).flatMap(([key, values]) =>
      values.map((value): [string, unknown] => [`${key}=${String(JSON.stringify(value))} ${String(value)}`, file({ ...wire, [key]: value })]),
    ),
  ]

  test.each(bad)('거절: %s', (_name, input) => {
    expect(decodeRounds(input).ok).toBe(false)
  })

  test('실패 결과에 입력 내용을 넣지 않는다', () => {
    const secret = 'SECRET-값'
    for (const input of [
      file({ ...wire, w: secret }),
      file({ ...wire, [secret]: 1 }),
      { v: secret, rounds: [] },
      { v: 1, rounds: [], [secret]: secret },
    ]) {
      const result = decodeRounds(input)
      expect(result.ok).toBe(false)
      expect(JSON.stringify(result)).not.toContain('SECRET')
    }
    expect(JSON.stringify(parseRoundsJson(secret))).not.toContain('SECRET')
  })

  test('실패 위치를 알려 준다', () => {
    expect(decodeRounds(file(wire, { ...wire, id: 'r2', w: 'X' }))).toEqual({
      ok: false,
      error: { code: 'invalid-value', field: 'w', index: 1 },
    })
  })
})

describe('JSON 내보내기', () => {
  const shoes = [
    shoe({ title: '=1+1' }),
    shoe({ id: SHOE_B, status: 'active', deletedAt: T0 + 9, conflictOf: SHOE_A }),
    shoe({ id: SHOE_C, title: '', rounds: many(200), revision: 0 }),
  ]

  test('한 슈를 내보내면 검증기가 통과시킨다', () => {
    expect(parseShoeExport(shoesToJson([shoes[0]!]))).toEqual({ ok: true, value: [shoes[0]] })
  })

  test('슈 3개와 모든 판이 파일 하나에 들어가고, conflictOf도 남는다', () => {
    expect(parseShoeExport(shoesToJson(shoes))).toEqual({ ok: true, value: shoes })
  })

  test('각 슈의 rounds는 rounds_json 검증기를 그대로 통과한다', () => {
    const parsed = JSON.parse(shoesToJson(shoes)) as { shoes: Array<{ rounds: unknown }> }
    expect(parsed.shoes.map((s) => decodeRounds(s.rounds).ok)).toEqual([true, true, true])
  })

  test('계산값은 내보내지 않는다', () => {
    const extra = { ...shoe(), roads: {}, bankerCount: 1 }
    const parsed = JSON.parse(shoesToJson([extra])) as { shoes: object[] }
    expect(Object.keys(parsed.shoes[0]!).sort()).toEqual(
      ['id', 'revision', 'rounds', 'schemaVersion', 'startedAt', 'status', 'title', 'updatedAt'],
    )
  })

  const exported = JSON.parse(shoesToJson([shoe()])) as { format: string; v: number; shoes: object[] }
  const withShoe = (over: object) => ({ ...exported, shoes: [{ ...exported.shoes[0], ...over }] })

  test.each<[string, unknown]>([
    ['null', null],
    ['다른 형식 이름', { ...exported, format: 'x' }],
    ['모르는 버전', { ...exported, v: 2 }],
    ['배열이 아닌 shoes', { ...exported, shoes: {} }],
    ['슈 ID 중복', { ...exported, shoes: [exported.shoes[0], exported.shoes[0]] }],
    ['null 슈', { ...exported, shoes: [null] }],
    ['UUID가 아닌 id', withShoe({ id: 'a' })],
    ['61자 제목', withShoe({ title: '가'.repeat(61) })],
    ['NUL이 든 제목', withShoe({ title: 'a\u0000' })],
    ['문자열이 아닌 제목', withShoe({ title: null })],
    ['모르는 상태', withShoe({ status: 'deleted' })],
    ['음수 revision', withShoe({ revision: -1 })],
    ['소수 startedAt', withShoe({ startedAt: 1.5 })],
    ['NaN updatedAt', withShoe({ updatedAt: NaN })],
    ['null deletedAt', withShoe({ deletedAt: null })],
    ['모르는 schemaVersion', withShoe({ schemaVersion: 2 })],
    ['잘못된 conflictOf', withShoe({ conflictOf: '' })],
    ['잘못된 rounds', withShoe({ rounds: [] })],
    ['모르는 키', withShoe({ extra: 1 })],
  ])('거절: %s', (_name, input) => {
    expect(decodeShoeExport(input).ok).toBe(false)
  })

  test('제목은 SQLite처럼 코드 포인트로 60자까지 받는다', () => {
    expect(decodeShoeExport(withShoe({ title: '🎲'.repeat(60) })).ok).toBe(true)
    expect(decodeShoeExport(withShoe({ title: '🎲'.repeat(61) })).ok).toBe(false)
  })

  test('버전은 1보다 큰 정수일 때만 미래 버전으로 알리고, 빠졌거나 깨진 값은 잘못된 값으로 본다', () => {
    expect(decodeShoeExport({ format: 'baccarat-scoreboard', v: 2, shoes: [], extra: true })).toEqual({
      ok: false,
      error: { code: 'unknown-version', field: 'v' },
    })
    for (const bad of [{ format: 'baccarat-scoreboard', shoes: [] }, { ...exported, v: 0 }, { ...exported, v: '1' }]) {
      expect(decodeShoeExport(bad)).toMatchObject({ ok: false, error: { code: 'invalid-value' } })
    }
    expect(decodeShoeExport(withShoe({ schemaVersion: 0 }))).toMatchObject({ ok: false, error: { code: 'invalid-value', field: 'schemaVersion' } })
  })

  test(`슈 ${MAX_SHOES}개까지 받고 그보다 많으면 거절한다`, () => {
    const shoeAt = (n: number) => ({
      ...exported.shoes[0],
      id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      rounds: { v: 1, rounds: [] },
    })
    const most = Array.from({ length: MAX_SHOES }, (_, n) => shoeAt(n))
    expect(decodeShoeExport({ ...exported, shoes: most }).ok).toBe(true)
    expect(decodeShoeExport({ ...exported, shoes: [...most, shoeAt(MAX_SHOES)] })).toEqual({
      ok: false,
      error: { code: 'too-many-shoes' },
    })
  })

  test('제어 문자와 양방향 제어 문자가 든 제목은 지우고 받는다', () => {
    const cleaned = decodeShoeExport(withShoe({ title: ' 저녁\u202E 슈\n' }))
    expect(cleaned.ok && cleaned.value[0]?.title).toBe('저녁 슈')
    const isolate = decodeShoeExport(withShoe({ title: '\u2066저녁\u2069' }))
    expect(isolate.ok && isolate.value[0]?.title).toBe('저녁')
  })

  test('대문자 UUID도 소문자로 통일해 같은 ID 중복을 막는다', () => {
    const upper = SHOE_A.toUpperCase()
    const single = decodeShoeExport(withShoe({ id: upper, conflictOf: SHOE_B.toUpperCase() }))
    expect(single.ok && [single.value[0]?.id, single.value[0]?.conflictOf]).toEqual([SHOE_A, SHOE_B])
    expect(decodeShoeExport({ ...exported, shoes: [exported.shoes[0], { ...exported.shoes[0], id: upper }] })).toEqual({
      ok: false,
      error: { code: 'duplicate-id', field: 'id', index: 1 },
    })
  })
})

describe('서버로 보내는 형식', () => {
  const copy = shoe({ conflictOf: SHOE_B, deletedAt: T0 })

  test('conflictOf가 들어가지 않는다', () => {
    const sent = toSyncShoe(copy)
    expect('conflictOf' in sent).toBe(false)
    const expected: Shoe = { ...copy }
    delete expected.conflictOf
    expect(decodeSyncShoe(JSON.parse(JSON.stringify(sent)))).toEqual({ ok: true, value: expected })
  })

  test('conflictOf가 붙은 입력은 거절한다', () => {
    expect(decodeSyncShoe({ ...toSyncShoe(copy), conflictOf: SHOE_B })).toEqual({
      ok: false,
      error: { code: 'unknown-key' },
    })
  })
})

test('동기화 형식 표시에는 서버로 보내는 모든 키가 들어 있다', () => {
  const sent = toSyncShoe(shoe({ deletedAt: T0, rounds: [round({ cards: [4, 1, 5, 2] })] }))
  const used = [sent, sent.rounds, ...sent.rounds.rounds].flatMap((value) => Object.keys(value))
  const known = (JSON.parse(SYNC_FORMAT) as unknown[]).flat()
  expect(used.filter((key) => !known.includes(key))).toEqual([])
})

describe('CSV 내보내기', () => {
  test('BOM, CRLF, 판마다 한 줄이며 다시 읽으면 원래 값과 같다', () => {
    const title = '가,"나"\r\n다\r라\n마'
    const csv = shoesToCsv([shoe({ title }), shoe({ id: SHOE_B, rounds: [round()] })])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    const [header, ...rows] = readCsv(csv.slice(1))
    expect(header).toEqual([
      'shoe_id', 'title', 'status', 'started_at', 'hand_number', 'round_id',
      'recorded_at', 'winner', 'player_pair', 'banker_pair', 'source',
    ])
    const expected = (id: string, name: string, list: Round[]) =>
      list.map((r, i) => [
        id, name, 'closed', '2026-12-23T06:17:58.290Z', String(i + 1), r.id,
        new Date(r.recordedAt).toISOString(), r.winner, String(r.playerPair), String(r.bankerPair), r.source,
      ])
    expect(rows).toEqual([...expected(SHOE_A, title, rounds), ...expected(SHOE_B, '저녁 슈', [round()])])
  })

  test('판이 없으면 머리글만 있다', () => {
    expect(readCsv(shoesToCsv([shoe({ rounds: [] })]).slice(1))).toHaveLength(1)
  })

  test.each([
    '=1+1', '+1', '-1', '@SUM(A1)', ' =1', '\t=1', '\n=1', '\r\n=1', '\u00a0=1', '\u3000=1', '\u200b=1',
    '\u0001=1', '＝1+1', '＋1', '－1', '＠a', '﹦1', '\tabc', '\rabc', '\nabc',
  ])('수식이 될 수 있는 %j 앞에 작은따옴표를 붙인다', (title) => {
    expect(titleCell(title)).toBe(`'${title}`)
  })

  test.each(['저녁 슈', 'a=1', ' abc', "'=1", '1-2', ''])('%j는 그대로 둔다', (title) => {
    expect(titleCell(title)).toBe(title)
  })

  test('제목이 아닌 값에도 적용한다', () => {
    const rows = readCsv(shoesToCsv([shoe({ rounds: [round({ id: '-abc' })] })]).slice(1))
    expect(rows[1]?.[5]).toBe("'-abc")
  })
})

describe('빠진 키와 모르는 키를 구분한다', () => {
  const shoe = { id: '', title: '', status: 'active', rounds: { v: 1, rounds: [] }, startedAt: 0, updatedAt: 0, revision: 0 }

  test.each([
    ['rounds_json', () => decodeRounds({ v: 1 }), () => decodeRounds({ v: 1, rounds: [], extra: 1 })],
    ['슈', () => decodeSyncShoe(shoe), () => decodeSyncShoe({ ...shoe, schemaVersion: 1, extra: 1 })],
    [
      '내보낸 파일',
      () => decodeShoeExport({ format: 'baccarat-scoreboard', v: 1 }),
      () => decodeShoeExport({ format: 'baccarat-scoreboard', v: 1, shoes: [], extra: 1 }),
    ],
  ])('%s', (_, missing, unknown) => {
    expect(missing()).toEqual({ ok: false, error: { code: 'invalid-value' } })
    expect(unknown()).toEqual({ ok: false, error: { code: 'unknown-key' } })
  })
})
