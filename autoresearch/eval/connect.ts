// 고정 평가 2. 슈 중간에 처음 연결했을 때, 사용자가 정답인 순서로 시작할 수 있는 비율.
// 오류 없이 읽은 화면을 실제 프로필의 열 수로 만든다. 왼쪽 열이 밀린 화면은 정보가 없어 따로 센다.
import type { Winner } from '@scoreboard/core'
import * as vision from '../../packages/vision/src/index.ts'
import { evolutionSpeedMobile as profile } from '../../packages/vision/src/profiles/evolutionSpeedMobile.ts'
import { look } from '../../packages/vision/src/testing/look.ts'
import { randomShoe, seeded, toCode } from '../../packages/vision/src/testing/random.ts'

/**
 * 후보가 많을 때 타이의 자리를 사용자에게 묻는 기능의 약속. 아직 없으면 시작하지 못한 것으로 센다.
 * planTies: 타이를 뺀 순서가 하나로 정해졌을 때 타이가 들어갈 수 있는 자리. after는 앞에 있는 뱅커·플레이어 판의 수.
 * completeTies: 자리마다 타이 수를 정하면 판 순서 전체를, 화면과 맞지 않으면 null을 돌려준다.
 */
type Plan = { spots: ReadonlyArray<{ after: number }> }
const api = vision as unknown as {
  planTies?: (screen: vision.BoardSnapshot, profile: vision.ScreenProfile) => Plan | null
  completeTies?: (plan: Plan, counts: readonly number[]) => Winner[] | null
}

const seed = Number(process.argv[2] ?? 1)
const SHOES = 4000
const random = seeded(seed)
/** 같은 쪽이 이어질 확률이 높은 슈. 꺾인 줄이 많다. */
const streaky = (): Winner[] => {
  const stay = 0.5 + random() * 0.4
  let last: Winner = 'banker'
  return Array.from({ length: 60 + Math.floor(random() * 26) }, () => {
    if (random() < 0.0952) return 'tie'
    return (last = random() < stay ? last : last === 'banker' ? 'player' : 'banker')
  })
}
const tiesAfter = (winners: readonly Winner[], plan: Plan) => {
  const found = new Map<number, number>()
  let main = 0
  for (const winner of winners) {
    if (winner === 'tie') found.set(main, (found.get(main) ?? 0) + 1)
    else main += 1
  }
  return plan.spots.map(({ after }) => found.get(after) ?? 0)
}

const tally = { picked: 0, one: 0, planned: 0, scrolled: 0, unable: 0, wrong: 0 }
const wrongs: string[] = []
const reasons: Record<string, number> = {}
let slowest = 0
for (let index = 0; index < SHOES; index += 1) {
  const winners = (index % 5 < 3 ? randomShoe(random) : streaky()).slice(0, index % 4 === 0 ? 20 + Math.floor(random() * 40) : undefined)
  const screen = look(winners, profile)
  const started = performance.now()
  const { candidates, problem } = vision.connectScreen(screen, [], profile)
  const plan = problem === 'too-many-ties' ? api.planTies?.(screen, profile) : null
  slowest = Math.max(slowest, performance.now() - started)
  const isTruth = (one: readonly Winner[] | null | undefined) => one?.join() === winners.join()
  if (candidates.length > 0) {
    if (!candidates.some(isTruth)) {
      tally.wrong += 1
      wrongs.push(toCode(winners))
    } else if (candidates.length === 1) tally.one += 1
    else tally.picked += 1
  } else if (plan) {
    if (isTruth(api.completeTies?.(plan, tiesAfter(winners, plan)))) tally.planned += 1
    else {
      tally.wrong += 1
      wrongs.push(toCode(winners))
    }
  } else if (problem === 'scrolled') tally.scrolled += 1
  else {
    tally.unable += 1
    reasons[problem ?? '?'] = (reasons[problem ?? '?'] ?? 0) + 1
  }
}
const score = (tally.one + tally.picked + tally.planned) / (SHOES - tally.scrolled)
console.log(JSON.stringify({ score, ...tally, reasons, slowest: Math.round(slowest), wrongs: wrongs.slice(0, 3) }))
