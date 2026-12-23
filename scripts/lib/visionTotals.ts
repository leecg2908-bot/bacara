// 확인용 녹화의 결과를 화면별로 더해 출시 기준과 비교한다 (PRD 7장, P6-T1.2).
import type { Truth, VariantReport } from './visionRun.ts'

/** 오류가 하나도 없을 때 95% 신뢰 상한은 약 3 ÷ 판 수다. 오류율 0.1%를 확인하려면 3,000판이 필요하다. */
export const ROUNDS_NEEDED = 3000

export interface CheckRun {
  truth: Pick<Truth, 'profileId' | 'purpose' | 'rounds'>
  reports: ReadonlyArray<Pick<VariantReport, 'variant' | 'record'>>
}

export interface ProfileTotal {
  profileId: string
  videos: number
  automatic: number
  wrong: number
  missing: number
  holds: number
  /** 연결한 뒤에 나온 판 가운데 확인을 요청한 비율 */
  holdRate: number
  wrongPairs: number
  verdict: 'pass' | 'wrong' | 'short'
}

/** 색 기준을 맞춘 녹화와, 같은 녹화의 크기나 화질을 바꾼 시험은 세지 않는다. 화면이 다르면 서로의 근거가 되지 않으므로 따로 센다. */
export function sumChecks(runs: readonly CheckRun[]): ProfileTotal[] {
  const checks = runs.flatMap(({ truth, reports }) => {
    const original = reports.find(({ variant }) => variant === '원본')
    return truth.purpose === 'check' && original ? [{ truth, record: original.record }] : []
  })
  return [...new Set(checks.map(({ truth }) => truth.profileId))].map((profileId) => {
    const group = checks.filter(({ truth }) => truth.profileId === profileId)
    const sum = (count: (one: (typeof group)[number]) => number) => group.reduce((total, one) => total + count(one), 0)
    const automatic = sum(({ record }) => record.automatic)
    const wrong = sum(({ record }) => record.wrong.length)
    const holds = sum(({ record }) => record.holds.length)
    const after = sum(({ truth, record }) => truth.rounds.length - record.connected)
    return {
      profileId,
      videos: group.length,
      automatic,
      wrong,
      missing: sum(({ record }) => record.missing),
      holds,
      holdRate: after === 0 ? 0 : holds / after,
      wrongPairs: sum(({ record }) => record.wrongPairs.length),
      verdict: wrong > 0 ? 'wrong' : automatic < ROUNDS_NEEDED ? 'short' : 'pass',
    }
  })
}
