import { describe, expect, it } from 'vitest'
import type { Variant } from './visionRun.ts'
import { sumChecks } from './visionTotals.ts'
import type { CheckRun } from './visionTotals.ts'

interface Shoe {
  profileId?: string
  purpose?: 'calibration' | 'check'
  rounds?: number
  connected?: number
  automatic?: number
  wrong?: number[]
  missing?: number
  holds?: number
  wrongPairs?: number[]
}

const recordOf = ({ connected = 10, automatic = 60, wrong = [], missing = 0, holds = 0, wrongPairs = [] }: Shoe) => ({
  connected,
  connectedAt: 0,
  automatic,
  wrong,
  wrongPairs,
  pairs: 0,
  missing,
  holds: Array.from({ length: holds }, (_, at) => ({ at, reason: 'unreadable' })),
  holdRate: 0,
  delay: { middle: 0, longest: 0 },
})

const run = (shoe: Shoe = {}, others: Variant[] = []): CheckRun => ({
  truth: {
    profileId: shoe.profileId ?? 'phone',
    purpose: shoe.purpose ?? 'check',
    rounds: Array.from({ length: shoe.rounds ?? 70 }, (_, index) => ({ index: index + 1, winner: 'banker', playerPair: null, bankerPair: null, resultAt: null, verified: true })),
  },
  reports: (['원본', ...others] as const).map((variant) => ({ variant, record: recordOf(shoe) })),
})
const times = (count: number, shoe: Shoe = {}) => Array.from({ length: count }, () => run(shoe))

describe('확인용 녹화를 화면별로 더하기 (P6-T1.2)', () => {
  it('3,000판을 채우고 틀린 판이 없으면 기준을 채운 것이다', () => {
    expect(sumChecks(times(50))).toEqual([
      { profileId: 'phone', videos: 50, automatic: 3000, wrong: 0, missing: 0, holds: 0, holdRate: 0, wrongPairs: 0, verdict: 'pass' },
    ])
  })

  it('한 판이라도 모자라면 채우지 못한 것이다', () => {
    expect(sumChecks([...times(49), run({ automatic: 59 })])).toMatchObject([{ automatic: 2999, verdict: 'short' }])
  })

  it('판이 아무리 많아도 틀린 판이 하나 있으면 채우지 못한 것이다', () => {
    expect(sumChecks([...times(80), run({ wrong: [31] })])).toMatchObject([{ automatic: 4860, wrong: 1, verdict: 'wrong' }])
  })

  it('색 기준을 맞춘 녹화는 세지 않는다', () => {
    expect(sumChecks(times(60, { purpose: 'calibration' }))).toEqual([])
    expect(sumChecks([...times(49), ...times(30, { purpose: 'calibration' })])).toMatchObject([{ videos: 49, automatic: 2940, verdict: 'short' }])
  })

  it('같은 녹화의 크기나 화질을 바꾼 시험은 판 수에 더하지 않는다', () => {
    expect(sumChecks([run({}, ['0.7배 크기', '화질 저하'])])).toMatchObject([{ videos: 1, automatic: 60 }])
  })

  it('화면마다 따로 센다. 다른 화면의 판으로 채울 수 없다', () => {
    expect(sumChecks([...times(50), ...times(10, { profileId: 'desktop' })])).toMatchObject([
      { profileId: 'phone', automatic: 3000, verdict: 'pass' },
      { profileId: 'desktop', automatic: 600, verdict: 'short' },
    ])
  })

  it('확인 요청 비율은 연결한 뒤에 나온 판으로 나눈다. 빠진 판과 틀린 페어도 더한다', () => {
    expect(sumChecks([run({ rounds: 70, connected: 10, holds: 3, missing: 2 }), run({ rounds: 60, connected: 20, holds: 2, wrongPairs: [30, 41] })])).toMatchObject([
      { holds: 5, holdRate: 0.05, missing: 2, wrongPairs: 2 },
    ])
  })

  it('연결하지 못한 녹화도 빠진 판으로 드러난다', () => {
    expect(sumChecks([run({ connected: 0, automatic: 0, missing: 70 })])).toMatchObject([{ videos: 1, automatic: 0, missing: 70, holdRate: 0, verdict: 'short' }])
  })
})
