import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { drawPanel, placeInScreen, randomShoe, roundsOf, seeded, toCode } from '@scoreboard/vision/testing'
import { calibration, findArea, fromBackup, readEvolution } from './engine.mjs'
import { checkedRounds } from './logic.js'

const SEQUENCE = calibration.map((round) => round.outcome).join('')
const [PROFILE] = SCREEN_PROFILES

const historyOf = (code) => [...code].map((outcome) => ({ outcome }))

/** 로드 판이 화면의 일부에만 있는 장면. scale은 로드 판과 화면을 함께 줄이거나 키운다. */
function screenOf(code, options = {}) {
  const { scale = 1 } = options
  const size = { width: Math.round(640 * scale), height: Math.round(360 * scale) }
  return placeInScreen(drawPanel(roundsOf(code), PROFILE, options), size, { x: Math.round(24 * scale), y: Math.round(100 * scale) })
}

/** 위치를 찾아 읽는다. 가린 화면은 가리기 전에 찾은 위치로 읽는다. */
const read = (code, history = '', options = {}) => {
  const { frame } = screenOf(code, options)
  return readEvolution(frame, findArea(screenOf(code, { ...options, cover: undefined, hideCounts: false }).frame), historyOf(history))
}

describe('읽은 결과', () => {
  it.each([0.6, 1, 1.5])('로드 판이 기준의 %s배여도 판 순서를 읽는다', (scale) => {
    expect(read(SEQUENCE, '', { scale })).toBe(SEQUENCE)
  })

  it('한 판씩 차례로 읽으면 빠지거나 겹치는 판이 없다', () => {
    let history = ''
    for (let count = 1; count <= SEQUENCE.length; count += 1) {
      const seen = read(SEQUENCE.slice(0, count), history)
      expect(seen.startsWith(history)).toBe(true)
      history = seen
    }
    expect(history).toBe(SEQUENCE)
    // 판마다 화면을 그려 읽는다. 바쁜 컴퓨터에서는 10초가 넘기도 한다.
  }, 60_000)

  it('대로가 밀려도 앞 기록이 있으면 이어 읽는다', () => {
    const code = 'BP'.repeat(23)
    expect(read(code, code.slice(0, -2), { scrolled: 5 })).toBe(code)
  })

  it('위치가 어긋나도 틀린 순서를 내지 않는다', () => {
    const seed = 20_261_226
    const random = seeded(seed)
    const shift = (most) => (random() * 2 - 1) * most
    let readable = 0
    for (let trial = 0; trial < 20; trial += 1) {
      const code = toCode(randomShoe(random)).slice(0, 3 + Math.floor(random() * 40))
      const { frame, region } = screenOf(code)
      const area = {
        x: region.x + shift(0.003) * region.width,
        y: region.y + shift(0.01) * region.height,
        w: region.width * (1 + shift(0.003)),
        h: region.height * (1 + shift(0.01)),
      }
      let seen = code
      try {
        seen = readEvolution(frame, area, [])
        readable += 1
      } catch {
        // 읽지 못해 보류하는 것은 괜찮다.
      }
      expect(seen, `시드 ${seed}, ${trial}번째, ${code}`).toBe(code)
    }
    expect(readable).toBeGreaterThan(5)
  })
})

describe('드래그한 영역 근처의 로드 판', () => {
  const [UPPER, LOWER] = ['BPPBBPBPPPB', 'PPBPBBBP']
  /** 두 테이블이 위아래로 보이는 화면. 드래그한 영역은 모서리마다 off화소씩 어긋난다. */
  const twoTables = (options = {}) => {
    const size = { width: 660, height: 420 }
    const [upper, lower] = [[UPPER, 20, options], [LOWER, 230, {}]].map(([code, y, drawing]) => placeInScreen(drawPanel(roundsOf(code), PROFILE, drawing), size, { x: 30, y }))
    const half = 210 * size.width * 4
    upper.frame.data.set(lower.frame.data.subarray(half), half)
    const drawn = ({ region }, off) => ({ x: region.x + off / size.width, y: region.y - off / size.height, w: region.width + off / size.width, h: region.height + off / size.height })
    return { frame: upper.frame, upper: (off) => drawn(upper, off), lower: (off) => drawn(lower, off) }
  }

  it.each([-25, -8, 3, 8, 25])('%i화소씩 어긋나게 드래그해도 그 판의 자리를 찾아 읽는다', (off) => {
    const { frame, upper, lower } = twoTables()
    expect(readEvolution(frame, findArea(frame, upper(off)), [])).toBe(UPPER)
    expect(readEvolution(frame, findArea(frame, lower(off)), [])).toBe(LOWER)
  })

  it('드래그한 판의 집계가 가려졌어도 옆 테이블을 대신 읽지 않는다', () => {
    const { frame, upper } = twoTables({ hideCounts: true })
    expect(() => findArea(frame, upper(8))).toThrow('대로를 찾지 못했습니다')
  })

  it('로드 판과 떨어진 곳이나 한 점을 드래그하면 찾지 못했다고 알린다', () => {
    const { frame } = screenOf(SEQUENCE)
    expect(() => findArea(frame, { x: 0, y: 0, w: 0.9, h: 0.25 })).toThrow('대로를 찾지 못했습니다')
    expect(() => findArea(frame, { x: 0.5, y: 0.5, w: 0, h: 0 })).toThrow('대로를 찾지 못했습니다')
  })
})

describe('읽지 않는 화면과 그 까닭', () => {
  it('검은 화면', () => {
    const { frame, region } = screenOf('BPB')
    const black = { ...frame, data: new Uint8ClampedArray(frame.data.length) }
    expect(() => findArea(black)).toThrow('화면이 검게 나옵니다')
    expect(() => readEvolution(black, { x: region.x, y: region.y, w: region.width, h: region.height }, [])).toThrow('화면이 검게 나옵니다')
  })

  it('로드 판이 없는 화면', () => {
    const frame = { width: 640, height: 360, data: new Uint8ClampedArray(640 * 360 * 4).fill(90) }
    expect(() => findArea(frame)).toThrow('대로를 찾지 못했습니다')
    expect(() => readEvolution(frame, { x: 0, y: 0, w: 1, h: 1 }, [])).toThrow('집계나 칸이 불명확합니다')
  })

  it('빈 로드 판', () => {
    expect(() => read('')).toThrow('빈 로드 판입니다')
    expect(() => read('', 'BPB')).toThrow('빈 로드 판입니다')
  })

  it.each([
    ['집계', { hideCounts: true }],
    ['대로의 빈칸', { cover: { x: 330, y: 50, width: 60, height: 40, color: [120, 90, 60] } }],
    ['대로의 결과', { cover: { x: 10, y: 45, width: 40, height: 40, color: [120, 90, 60] } }],
  ])('%s가 가려진 화면', (_, options) => {
    expect(() => read(SEQUENCE, '', options)).toThrow('집계나 칸이 불명확합니다')
  })

  it('중국점만 가려졌으면 중국점도 보라고 한다', () => {
    const cover = { x: 200, y: 126, width: 60, height: 40, color: [150, 20, 30] }
    expect(() => read(SEQUENCE, '', { cover })).toThrow('중국점')
  })

  it('작아서 읽지 못하면 가려졌다고 하지 않고 확대하라고 한다', () => {
    expect(() => read(SEQUENCE, '', { scale: 0.45 })).toThrow('화면을 확대하세요')
    expect(() => read(SEQUENCE, '', { scale: 0.5 })).toThrow('화면을 확대하세요')
  })

  it('다른 슈', () => {
    expect(() => read('BBPPB', 'PPB')).toThrow('다른 슈이거나 기록과 다릅니다')
    expect(() => read('BBPPB', 'PPBPBPBPBP')).toThrow('다른 슈이거나 기록과 다릅니다')
  })

  it('같은 슈의 앞 시점으로 되감은 화면을 다른 슈라고 하지 않는다', () => {
    expect(() => read(SEQUENCE.slice(0, 20), SEQUENCE)).toThrow('화면의 판이 기록보다 적습니다')
  })

  it('대로가 밀려 첫 판이 보이지 않으면 위치가 틀렸다고 하지 않는다', () => {
    expect(() => read('BP'.repeat(23), '', { scrolled: 5 })).toThrow('왼쪽 열이 화면에 없어')
  })

  it('타이가 첫 판의 앞인지 뒤인지 알 수 없는 화면', () => {
    expect(() => read('TB')).toThrow('가능한 순서가 여러 개입니다')
    expect(read('TB', 'T')).toBe('TB')
  })
})

describe('스코어보드 백업', () => {
  const backup = (change = () => {}) => {
    const file = JSON.parse(readFileSync(new URL('./backup.json', import.meta.url), 'utf8'))
    change(file)
    return file
  }

  it.each([
    ['없는 값', () => null],
    ['글자', () => 'BPB'],
    ['슈 목록이 없음', () => backup((file) => delete file.shoes)],
    ['모르는 버전', () => backup((file) => (file.v = 2))],
    ['모르는 결과', () => backup((file) => (file.shoes[0].rounds.rounds[0].w = 'X'))],
    ['숫자가 아닌 시각', () => backup((file) => (file.shoes[0].startedAt = '어제'))],
    ['날짜로 바꿀 수 없는 시각', () => backup((file) => (file.shoes[0].startedAt = 1e300))],
    ['같은 판이 두 번', () => backup(({ shoes: [shoe] }) => shoe.rounds.rounds.push(shoe.rounds.rounds[0]))],
  ])('%s이면 한 슈도 열지 않는다', (_, make) => {
    expect(() => fromBackup(make())).toThrow('스코어보드 백업 형식 또는 버전을 확인하세요.')
  })

  const withCards = (hands) => fromBackup(backup(({ shoes: [{ rounds }] }) => {
    rounds.rounds = hands.map(([w, c], index) => ({ ...rounds.rounds[0], id: String(index), w, ...(c && { c }) }))
  }))[0].rounds

  it('카드도 옮기되, 결과나 추가 카드 규칙과 맞지 않는 판의 카드만 뺀다', () => {
    const rounds = withCards([['P', [9, 1, 0, 0]], ['B', [0, 6, 0, 0, 5]], ['B', [9, 1, 0, 0]], ['P', [6, 0, 0, 3]], ['T']])
    expect(rounds.map((round) => round.outcome + round.cards)).toEqual(['P9100', 'B06005', 'B', 'P', 'T'])
    expect(checkedRounds(rounds)).toEqual(rounds)
  })

  it('한 슈에 든 것보다 카드가 많으면 어느 판이 틀렸는지 알 수 없어 카드를 모두 뺀다', () => {
    const rounds = withCards([['P', [9, 1, 0, 0]], ...new Array(9).fill(['T', [4, 4, 4, 4]])])
    expect(rounds.map((round) => round.cards).join('')).toBe('')
    expect(checkedRounds(rounds)).toHaveLength(10)
  })

  it('숨긴 슈와 빈 슈만 있으면 표시할 판이 없다고 한다', () => {
    const file = backup(({ shoes }) => {
      shoes[0].deletedAt = 0
      shoes[1].rounds.rounds = []
    })
    expect(() => fromBackup(file)).toThrow('백업에 표시할 판이 없습니다.')
  })
})
