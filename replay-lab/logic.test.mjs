import { describe, expect, it } from 'vitest'
import { additions, base, checkedHand, checkedRounds, enumerate, fresh, newRound, outcomes, readGrid, score, timeline } from './logic.js'

const SEQUENCE = 'BBPTPBPPTBBBBPTPBBPPBPTB'
const roundsOf = (text) => checkedRounds([...text].map((outcome) => newRound(outcome)))
const withCards = (outcome, cards) => ({ ...newRound(outcome), cards })
const sum = (values) => values.reduce((total, value) => total + value, 0)
const expectNear = (actual, expected) => expect(Math.abs(actual - expected), `${actual} / ${expected}`).toBeLessThan(1e-12)

describe('checkedHand', () => {
  it.each([
    ['4821', 'B'], ['9100', 'P'], ['8899', 'T'],
    ['60035', 'B'], ['60038', 'P'], ['06005', 'B'],
    ['03008', 'P'], ['030070', 'P'], ['060064', 'P'],
  ])('%s의 결과는 %s다', (cards, outcome) => {
    expect(checkedHand(cards)).toBe(outcome)
  })

  it.each([
    ['', '숫자 4~6개'], ['0000a', '숫자 4~6개'], ['4821000', '숫자 4~6개'],
    ['48210', '추가 카드가 없는'], ['060050', '추가 카드가 없는'], ['600389', '추가 카드가 없는'],
    ['6003', '추가 카드가 필요'], ['03007', '추가 카드가 필요'],
  ])('규칙에 맞지 않는 %j는 까닭을 알리고 거절한다', (cards, message) => {
    expect(() => checkedHand(cards)).toThrow(message)
  })
})

describe('enumerate', () => {
  it('새 8덱의 기본 확률은 전체 조합의 수와 맞는다', () => {
    // 카드 여섯 장을 순서대로 뽑는 경우의 수
    const counts = [2292252566437888, 2230518282592256, 475627426473216]
    const total = 416 * 415 * 414 * 413 * 412 * 411
    expect(sum(counts)).toBe(total)
    base.forEach((probability, index) => expectNear(probability, counts[index] / total))
  })

  it('뱅커, 플레이어, 타이 순서로 돌려준다', () => {
    // 1 여섯 장이면 언제나 3 대 3 타이다.
    expect(enumerate([0, 6, 0, 0, 0, 0, 0, 0, 0, 0])).toEqual([0, 0, 1])
    expect(outcomes).toEqual(['B', 'P', 'T'])
    expect(base[0]).toBeGreaterThan(base[1])
  })

  it('여섯 장보다 적게 남으면 계산하지 않는다', () => {
    expect(enumerate([5, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull()
    expect(enumerate(new Array(10).fill(0))).toBeNull()
  })
})

describe('checkedRounds', () => {
  it('저장했다가 다시 읽은 기록을 그대로 돌려준다', () => {
    const rounds = roundsOf('BTTP')
    expect(checkedRounds(JSON.parse(JSON.stringify(rounds)))).toEqual(rounds)
  })

  it('모르는 결과, 잘못된 시각, 결과와 다른 카드를 거절한다', () => {
    expect(() => roundsOf('BPX')).toThrow('3판 형식')
    expect(() => checkedRounds([{ ...newRound('B'), time: -1 }])).toThrow('1판 형식')
    expect(() => checkedRounds([withCards('P', '4821')])).toThrow('1판의 결과와 카드가 다릅니다')
  })

  it('104판까지 받는다', () => {
    expect(roundsOf('B'.repeat(104))).toHaveLength(104)
    expect(() => roundsOf('B'.repeat(105))).toThrow('최대 104판')
  })

  it('같은 점수의 카드를 8덱보다 많이 쓸 수 없다', () => {
    const eightFours = (count) => new Array(count).fill(withCards('T', '4444'))
    expect(checkedRounds(eightFours(8))).toHaveLength(8)
    expect(() => checkedRounds(eightFours(9))).toThrow('8덱의 카드 수')
  })

  it('카드를 모르는 판도 네 장으로 세어 416장까지만 받는다', () => {
    const full = [withCards('P', '030070'), withCards('P', '030070'), ...roundsOf('B'.repeat(101))]
    expect(checkedRounds(full)).toHaveLength(103)
    expect(() => checkedRounds(full.with(2, withCards('B', '06005')))).toThrow('한 슈의 카드 수')
  })
})

describe('timeline', () => {
  it('각 시점의 확률은 그 뒤의 결과에 영향을 받지 않는다', () => {
    const rounds = roundsOf(SEQUENCE)
    const rows = timeline(rounds)
    for (let index = 0; index < rounds.length; index += 1) {
      const past = rounds.slice(0, index)
      expect(timeline(past)[index]).toEqual(rows[index])
      expect(timeline([...past, ...roundsOf('TTTPBB')])[index]).toEqual(rows[index])
    }
  })

  it('직전 결과가 같았던 판만 기본 확률 30판에 더한다', () => {
    const rounds = roundsOf(SEQUENCE)
    timeline(rounds).forEach((row, index) => {
      const last = rounds[index - 1]?.outcome
      const followers = rounds.slice(0, index).filter((_, at) => at > 0 && rounds[at - 1].outcome === last)
      expect(row.n).toBe(followers.length)
      row.trend.forEach((probability, side) => {
        const seen = followers.filter((round) => round.outcome === outcomes[side]).length
        expectNear(probability, (base[side] * 30 + seen) / (30 + followers.length))
      })
    })
  })

  it('확인한 카드만 빼고, 카드를 모르는 판부터는 카드 구성 확률을 내지 않는다', () => {
    const rows = timeline([withCards('B', '4821'), newRound('B'), withCards('B', '0801')])
    const left = fresh()
    for (const card of [4, 8, 2, 1]) left[card] -= 1
    expect(rows[0].shoe).toEqual(base)
    expect(rows[1]).toMatchObject({ remaining: 412, shoe: enumerate(left) })
    expect(rows[1].shoe).not.toEqual(base)
    expect(rows.slice(2).map((row) => row.shoe)).toEqual([null, null])
  })

  it('104판을 채워도 확률의 합은 1이다', () => {
    const rows = timeline(roundsOf('B'.repeat(104)))
    expect(rows).toHaveLength(105)
    expect(rows[104].n).toBe(103)
    expectNear(sum(rows[104].trend), 1)
  })

  it('이전 계산은 앞선 카드가 모두 같은 시점에만 다시 쓴다', () => {
    const rounds = [withCards('B', '4821'), withCards('P', '9100'), withCards('T', '8899')]
    const rows = timeline(rounds)
    const edited = rounds.with(1, withCards('B', '0801'))
    const reused = timeline(edited, rows)
    expect(reused).toEqual(timeline(edited))
    expect(reused[1].shoe).toBe(rows[1].shoe)
    expect(reused[2].shoe).not.toEqual(rows[2].shoe)
    expect(timeline(rounds.with(0, newRound('B')), rows).slice(1).map((row) => row.shoe)).toEqual([null, null, null])
    expect(timeline(rounds.slice(0, 1), rows)).toEqual(rows.slice(0, 2))
  })
})

describe('score', () => {
  const rounds = roundsOf(SEQUENCE)
  const rows = timeline(rounds)

  it('확률과 실제 결과의 차이를 제곱해 더한다', () => {
    expectNear(score(rounds, rows, 1, 'prior').error, (1 - base[0]) ** 2 + base[1] ** 2 + base[2] ** 2)
    expect(score(rounds, rows, 0, 'prior')).toEqual({ n: 0, error: null, ref: null })
  })

  it('고른 시점까지의 판만 채점한다', () => {
    const past = rounds.slice(0, 11)
    expect(score(rounds, rows, 11, 'trend')).toEqual(score(past, timeline(past), 11, 'trend'))
  })

  it('확률이 없는 판은 비교하는 기본 확률의 오차에서도 뺀다', () => {
    const partial = [withCards('B', '4821'), ...roundsOf('TPB')]
    const shoe = score(partial, timeline(partial), 4, 'shoe')
    expect(shoe.n).toBe(2)
    expectNear(shoe.ref, score(partial, timeline(partial), 2, 'prior').error)
  })
})

describe('readGrid', () => {
  const COLORS = { B: [216, 29, 57], P: [41, 113, 215], T: [23, 168, 84] }
  const CELL = 32
  const read = (sequence, { cols = 12, radius = 14, background = [0, 0, 0] } = {}) => {
    const width = cols * CELL
    const height = 6 * CELL
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const bead = COLORS[sequence[Math.floor(x / CELL) * 6 + Math.floor(y / CELL)]]
        const inside = Math.hypot((x % CELL) - 16, (y % CELL) - 16) < radius
        pixels.set(bead && inside ? bead : background, 4 * (width * y + x))
      }
    }
    return readGrid(pixels, width, height, cols)
  }

  it.each([
    ['어두운 배경', { background: [40, 44, 52] }],
    ['흰 배경', { background: [255, 255, 255] }],
    ['작은 구슬', { radius: 8 }],
  ])('왼쪽 위부터 열마다 여섯 칸씩 읽는다: %s', (_, options) => {
    expect(read(SEQUENCE, options)).toBe(SEQUENCE)
  })

  it.each([[1, 1], [6, 1], [7, 2], [72, 12], [240, 40]])('%i판을 %i열에서 읽는다', (count, cols) => {
    const sequence = 'BPPTB'.repeat(48).slice(0, count)
    expect(read(sequence, { cols })).toBe(sequence)
  })

  it('중간에 빈칸이 있으면 멈춘다', () => {
    expect(() => read('BP PT')).toThrow('1열 4행')
    expect(() => read('BPTBP PT')).toThrow('2열 1행')
  })

  it('구슬이 없거나, 너무 작거나, 배경이 구슬 색이면 멈춘다', () => {
    expect(() => read('')).toThrow('구슬을 찾지 못했습니다')
    expect(() => read(SEQUENCE, { radius: 6 })).toThrow('1열 1행')
    expect(() => read(SEQUENCE, { background: COLORS.T })).toThrow('1열 1행')
    expect(() => read('B'.repeat(72), { radius: CELL })).toThrow('1열 1행')
  })
})

describe('additions', () => {
  it('기록 뒤에 새로 나온 판만 돌려준다', () => {
    expect(additions(SEQUENCE, SEQUENCE)).toBe('')
    expect(additions(SEQUENCE, `${SEQUENCE}BB`)).toBe('BB')
    expect(additions('', 'B'.repeat(104))).toHaveLength(104)
  })

  it('앞부분이 다르거나 한 슈를 넘으면 거절한다', () => {
    expect(() => additions(SEQUENCE, `P${SEQUENCE}`)).toThrow('기존 기록과 다릅니다')
    expect(() => additions(SEQUENCE, `P${SEQUENCE.slice(1, -1)}`)).toThrow('기존 기록과 다릅니다')
    expect(() => additions('', 'B'.repeat(105))).toThrow('한 슈를 초과')
  })

  it('화면이 기록의 앞부분과 같으면 다르다고 하지 않고 이전 화면이라고 알린다', () => {
    for (const count of [1, SEQUENCE.length - 1]) {
      expect(() => additions(SEQUENCE, SEQUENCE.slice(0, count))).toThrow('화면의 판이 기록보다 적습니다')
    }
  })
})
