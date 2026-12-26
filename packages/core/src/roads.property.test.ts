// P1-T1.1: 로드 엔진과 문로를 따로 작성한 판정기와 무작위 슈로 비교한다.
import { describe, expect, it } from 'vitest'
import fixture from '../../../fixtures/evolution-speed-mobile/shoe-01.json' with { type: 'json' }
import { buildAskRoad } from './askRoad.ts'
import { buildBigRoad, buildDerivedRoad, deriveRoadSequence } from './roads.ts'
import {
  judgeAsk,
  judgeBigRoad,
  judgeColors,
  judgeDerivedRoad,
  type Fault,
  type Lookback,
} from './testing/independentRoads.ts'
import type { DerivedRoadName, MainWinner, RoadColor, RoadInput, Winner } from './types.ts'

const ROADS: ReadonlyArray<readonly [DerivedRoadName, Lookback]> = [['eye', 1], ['small', 2], ['cockroach', 3]]
const SIDES: readonly MainWinner[] = ['banker', 'player']
const LETTER: Record<Winner, string> = { banker: 'B', player: 'P', tie: 'T' }
const WINNER: Record<string, Winner> = { B: 'banker', P: 'player', T: 'tie' }

const RANDOM_SEED = 20261223
const RANDOM_SHOES = 6000
/** 제한 시간은 시험마다 재므로 나눠 돌린다. 시드가 이어져 나누기 전과 같은 슈를 본다. */
const SHOES_PER_TEST = 1000
const BIASED_SEED = 77000000
const BIASED_SHOES = 800
/** 슈마다 문로를 확인하는 지점 수. 마지막 지점(슈 전체)을 포함한다. */
const ASK_POINTS = 5

const toRecords = (text: string): RoadInput[] =>
  [...text].map((letter, i) => ({ id: `r${i}`, winner: WINNER[letter]!, playerPair: false, bankerPair: false }))
const toText = (records: readonly RoadInput[]) => records.map((r) => LETTER[r.winner]).join('')

/** 시드를 받는 난수(mulberry32) */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 실제 확률에 가까운 슈: 뱅커 45.86%, 플레이어 44.62%, 타이 9.52% */
function realisticShoe(seed: number): string {
  const random = randomFrom(seed)
  const length = 60 + Math.floor(random() * 26)
  let text = ''
  for (let i = 0; i < length; i++) {
    const x = random()
    text += x < 0.4586 ? 'B' : x < 0.9048 ? 'P' : 'T'
  }
  return text
}

/** 긴 줄이 자주 나오는 슈: 직전 승자가 75~95% 확률로 이어진다. */
function biasedShoe(seed: number): string {
  const random = randomFrom(seed)
  const length = 60 + Math.floor(random() * 26)
  const stay = 0.75 + random() * 0.2
  let side = random() < 0.5 ? 'B' : 'P'
  let text = ''
  for (let i = 0; i < length; i++) {
    if (random() < 0.05) {
      text += 'T'
      continue
    }
    if (random() >= stay) side = side === 'B' ? 'P' : 'B'
    text += side
  }
  return text
}

const plain = <T>(cells: ReadonlyArray<{ row: number; col: number; value: T }>) =>
  cells.map((c) => `${c.row},${c.col},${String(c.value)}`).join(' ')
const position = (cell: { row: number; col: number } | null | undefined) =>
  cell ? `${cell.row},${cell.col}` : '없음'

interface Difference {
  what: string
  product: string
  judge: string
}

const differ = (what: string, product: string, judge: string): Difference | null =>
  product === judge ? null : { what, product, judge }

/** 대로 배치와 중국점 3개의 색, 배치 */
function compareRoads(records: readonly RoadInput[], fault?: Fault): Difference | null {
  let found = differ('대로', plain(buildBigRoad(records)), plain(judgeBigRoad(records, fault)))
  for (const [name, n] of ROADS) {
    found ??=
      differ(`${name} 색`, deriveRoadSequence(records, n).join(' '), judgeColors(records, n, fault).join(' ')) ??
      differ(`${name} 배치`, plain(buildDerivedRoad(records, n)), plain(judgeDerivedRoad(records, n, fault)))
  }
  return found
}

/** 문로 색과 예상 칸을 판정기, 그리고 실제로 그 판을 넣은 제품 결과와 비교한다. */
function compareAsk(records: readonly RoadInput[], fault?: Fault): Difference | null {
  const asked = buildAskRoad(records)
  const lengths = ROADS.map(([, n]) => buildDerivedRoad(records, n).length)
  for (const side of SIDES) {
    const added: RoadInput[] = [...records, { id: 'next', winner: side, playerPair: false, bankerPair: false }]
    for (const [road, [name, n]] of ROADS.entries()) {
      const color: RoadColor | null = asked[side][name]
      const cell = asked.previewCells[side][name]
      const shown = `${color ?? '없음'} @ ${position(cell)}`

      const expected = judgeAsk(records, n, side, fault)
      const judged = differ(`問路 ${side} ${name}`, shown, `${expected.color ?? '없음'} @ ${position(expected.cell)}`)
      if (judged) return judged

      const after = buildDerivedRoad(added, n)
      const last = after.length > lengths[road]! ? after.at(-1)! : null
      const inserted = differ(
        `問路 ${side} ${name} (판을 실제로 넣은 결과)`,
        shown,
        `${last?.value ?? '없음'} @ ${position(last)}`,
      )
      if (inserted) return inserted
    }
  }
  return null
}

/** 같은 항목의 불일치가 유지되는 동안 판을 하나씩 빼서 재현 순서를 줄인다. */
function shrink(records: readonly RoadInput[], compare: (r: readonly RoadInput[]) => Difference | null) {
  const what = compare(records)!.what
  const stillDiffers = (text: string) => compare(toRecords(text))?.what === what
  let text = toText(records)
  for (let length = 1; length <= text.length; length++) {
    if (stillDiffers(text.slice(0, length))) {
      text = text.slice(0, length)
      break
    }
  }
  for (let i = text.length - 1; i >= 0; i--) {
    const shorter = text.slice(0, i) + text.slice(i + 1)
    if (stillDiffers(shorter)) text = shorter
  }
  return { sequence: text, ...compare(toRecords(text))! }
}

function assertSame(
  seed: number,
  records: readonly RoadInput[],
  compare: (r: readonly RoadInput[]) => Difference | null,
) {
  if (!compare(records)) return
  const shortest = shrink(records, compare)
  throw new Error(
    [
      `불일치: ${shortest.what}`,
      `시드: ${seed}`,
      `전체 순서: ${toText(records)}`,
      `가장 짧은 재현: ${shortest.sequence}`,
      `제품: ${shortest.product || '(빈 값)'}`,
      `판정기: ${shortest.judge || '(빈 값)'}`,
    ].join('\n'),
  )
}

function askLengths(seed: number, length: number): number[] {
  const random = randomFrom(seed ^ 0x5eed)
  const picked = Array.from({ length: ASK_POINTS - 1 }, () => Math.floor(random() * length))
  return [...picked, length]
}

/** 꺾인 줄(같은 결과가 오른쪽으로 이어짐)이 있는지, 바닥에 닿기 전에 꺾였는지 */
function tails(records: readonly RoadInput[]) {
  const cells = judgeBigRoad(records)
  let tail = false
  let early = false
  cells.forEach((cell, i) => {
    const previous = cells[i - 1]
    if (previous && previous.value === cell.value && previous.row === cell.row) {
      tail = true
      if (cell.row < 5) early = true
    }
  })
  return { tail, early }
}

function compareShoes(label: string, count: number, seedBase: number, shoe: (seed: number) => string) {
  let points = 0
  let tailShoes = 0
  let earlyShoes = 0
  for (let i = 0; i < count; i++) {
    const seed = seedBase + i
    const records = toRecords(shoe(seed))
    assertSame(seed, records, compareRoads)
    for (const length of askLengths(seed, records.length)) {
      assertSame(seed, records.slice(0, length), compareAsk)
      points++
    }
    const { tail, early } = tails(records)
    if (tail) tailShoes++
    if (early) earlyShoes++
  }
  console.log(
    `${label}: 슈 ${count}, 問路 지점 ${points}, 꺾인 줄이 있는 슈 ${tailShoes}, 바닥 전에 꺾인 슈 ${earlyShoes}`,
  )
  return { points, tailShoes, earlyShoes }
}

describe('판정기 손계산 사례', () => {
  const cellsOf = (text: string) => judgeBigRoad(toRecords(text)).map((c) => [c.row, c.col])

  it('타이는 무시하고 결과가 바뀌면 새 줄을 시작한다', () => {
    expect(cellsOf('TBTBTPT')).toEqual([[0, 0], [1, 0], [0, 1]])
  })

  it('B×8, P×8: 뱅커 꼬리에 막힌 플레이어는 한 칸 위에서 꺾인다', () => {
    expect(cellsOf('BBBBBBBBPPPPPPPP')).toEqual([
      [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [5, 1], [5, 2],
      [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [4, 2], [4, 3], [4, 4],
    ])
  })

  it('꺾인 줄은 아래가 비어도 다시 내려가지 않는다', () => {
    // 플레이어 줄이 4행에서 꺾인 뒤 지금 칸 (4,4)의 아래 (5,4)는 비어 있지만 오른쪽으로 간다.
    expect(cellsOf('BBBBBBBBPPPPPPPPP').at(-1)).toEqual([4, 5])
  })

  it('새 줄은 직전 줄이 시작한 열의 오른쪽에서 시작한다', () => {
    expect(cellsOf('BBBBBBBBPB').slice(-2)).toEqual([[0, 1], [0, 2]])
  })

  it('중국점 색', () => {
    const records = toRecords('BBPBBB')
    // 대안로: 셋째 줄 첫 판(1≠2) 파랑, 둘째 판(윗칸만 있음) 파랑, 셋째 판(윗칸도 없음) 빨강
    expect(judgeColors(records, 1)).toEqual(['blue', 'blue', 'red'])
    // 소로: 둘째 판(같은 높이 있음) 빨강, 셋째 판(윗칸만 있음) 파랑
    expect(judgeColors(records, 2)).toEqual(['red', 'blue'])
    expect(judgeColors(records, 3)).toEqual([])
    // 새 줄 첫 판에서 길이가 같으면 빨강
    expect(judgeColors(toRecords('BPBPB'), 1)).toEqual(['red', 'red', 'red'])
    expect(judgeColors(toRecords('BPBPB'), 2)).toEqual(['red', 'red'])
    expect(judgeColors(toRecords('BPBPB'), 3)).toEqual(['red'])
  })

  it('問路', () => {
    const records = toRecords('BBPBB')
    expect(judgeAsk(records, 1, 'banker')).toEqual({ color: 'red', cell: { row: 0, col: 1 } })
    expect(judgeAsk(records, 1, 'player')).toEqual({ color: 'blue', cell: { row: 2, col: 0 } })
    expect(judgeAsk(records, 3, 'banker')).toEqual({ color: null, cell: null })
  })
})

describe('무작위 비교', () => {
  const starts = Array.from({ length: RANDOM_SHOES / SHOES_PER_TEST }, (_, i) => i * SHOES_PER_TEST)

  it.each(starts)(`실제 확률 ${RANDOM_SHOES}슈 중 %i번부터 ${SHOES_PER_TEST}슈: 대로, 중국점, 問路`, { timeout: 120_000 }, (start) => {
    const result = compareShoes('실제 확률', SHOES_PER_TEST, RANDOM_SEED + start, realisticShoe)
    expect(result.points).toBe(SHOES_PER_TEST * ASK_POINTS)
  })

  it(`긴 줄이 많은 ${BIASED_SHOES}슈: 꺾인 줄과 충돌`, { timeout: 120_000 }, () => {
    const result = compareShoes('긴 줄', BIASED_SHOES, BIASED_SEED, biasedShoe)
    expect(result.tailShoes).toBeGreaterThan(BIASED_SHOES / 2)
    expect(result.earlyShoes).toBeGreaterThan(BIASED_SHOES / 10)
  })
})

describe('일부러 틀린 판정기는 걸러진다', () => {
  const faults: readonly Fault[] = [
    'tail-goes-down-again',
    'skip-above-rule',
    'wrong-distance',
    'new-column-inverted',
    'ignore-occupied-top',
  ]

  it.each(faults)('%s', (fault) => {
    const shoes = Array.from({ length: 200 }, (_, i) => toRecords(biasedShoe(BIASED_SEED + i)))
    expect(shoes.some((records) => compareRoads(records, fault) !== null)).toBe(true)
  })
})

describe('샘플 영상의 問路 표시', () => {
  // 화면 머리글의 P?, B? 표시를 눈으로 읽은 값. 순서는 대안로, 소로, 갑충로. r=빨강, b=파랑
  const scenes = [
    { round: 12, player: 'brb', banker: 'rbr' },
    { round: 22, player: 'rbb', banker: 'brr' },
    { round: 34, player: 'rbb', banker: 'brr' },
    { round: 43, player: 'rrr', banker: 'bbb' },
  ]
  const color: Record<string, RoadColor> = { r: 'red', b: 'blue' }
  const outcome = (text: string) => ({ eye: color[text[0]!]!, small: color[text[1]!]!, cockroach: color[text[2]!]! })
  const shoe: RoadInput[] = fixture.rounds.map((round) => ({
    id: `v${round.index}`,
    winner: round.winner as Winner,
    playerPair: round.playerPair ?? false,
    bankerPair: round.bankerPair ?? false,
  }))

  it.each(scenes)('# $round', ({ round, player, banker }) => {
    const records = shoe.slice(0, round)
    const expected = { player: outcome(player), banker: outcome(banker) }

    const judged = (side: MainWinner) =>
      Object.fromEntries(ROADS.map(([name, n]) => [name, judgeAsk(records, n, side).color]))
    expect({ player: judged('player'), banker: judged('banker') }).toEqual(expected)

    const asked = buildAskRoad(records)
    expect({ player: asked.player, banker: asked.banker }).toEqual(expected)
  })
})
