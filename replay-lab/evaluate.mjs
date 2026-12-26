// 복기실의 세 확률이 기본 확률보다 실제로 나은지 잰다. 사용법: node replay-lab/evaluate.mjs
// 모의 슈는 시드가 같으면 몇 갈래로 나눠 돌려도 같은 값이 나온다.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { readHand } from '@scoreboard/core'
import { calibration } from './engine.mjs'
import { base, fresh, newRound, outcomes, score, timeline } from './logic.js'

export const SEED = 20261226
export const SHOES = 360
const WORKERS = 3
const RESAMPLES = 10_000
const METHODS = ['trend', 'shoe']
const CODE = { banker: 'B', player: 'P', tie: 'T' }
/** 끝에서 이만큼 앞에 컷 카드를 둔다. 카지노마다 다르며 여기서는 흔한 값을 골랐다. */
const CUT = 14

/** mulberry32. Math.random은 시드를 정할 수 없다. */
export function random(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32
  }
}

/** 8덱을 섞어 한 슈를 끝까지 나눈다. 첫 카드의 점수만큼 버리고, 컷 카드가 나온 판의 다음 판까지 한다. */
export function dealShoe(index, seed = SEED) {
  const next = random(seed + Math.imul(index, 0x9e3779b1))
  const deck = fresh().flatMap((count, value) => Array(count).fill(value))
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  let at = 1 + (deck[0] || 10)
  const deal = () => {
    const cards = deck.slice(at, at + 4)
    at += 4
    let hand = readHand(cards)
    while (!hand) {
      cards.push(deck[at++])
      hand = readHand(cards)
    }
    return { ...newRound(CODE[hand.winner]), cards: cards.join('') }
  }
  const rounds = []
  while (at < deck.length - CUT) rounds.push(deal())
  return [...rounds, deal()]
}

/** 기본 확률과의 점수 차이의 합. 양수면 기본 확률보다 나쁘다. */
const against = ({ n, error, ref }) => ({ n, sum: (error - ref) * n })

/** 한 슈를 채점한다. 두 방식 모두 같은 판의 기본 확률과 짝지어 비교한다. */
export function scoreShoe(index, seed = SEED) {
  // 원본 기록과 같은 자리(11~44판)를 따로 채점할 수 있게 근거를 똑같이 붙인다.
  const rounds = dealShoe(index, seed).map((round, i) => ({ ...round, evidence: calibration[i]?.evidence }))
  const rows = timeline(rounds)
  const result = { rounds: rounds.length, wins: outcomes.map((outcome) => rounds.filter((round) => round.outcome === outcome).length) }
  result.prior = score(rounds, rows, rounds.length, 'prior').error * rounds.length
  for (const key of METHODS) result[key] = against(score(rounds, rows, rounds.length, key))
  result.window = against(score(rounds, rows, calibration.length, 'trend', true))
  return result
}

export const meanOf = (items) => items.reduce((sum, item) => sum + item.sum, 0) / items.reduce((sum, item) => sum + item.n, 0)

/** 평균 차이의 95% 구간. 묶음(슈나 판)을 통째로 다시 뽑는 부트스트랩이다. */
export function interval(items, seed = SEED, resamples = RESAMPLES) {
  const next = random(seed)
  const means = Float64Array.from({ length: resamples }, () => {
    let sum = 0
    let n = 0
    for (let i = 0; i < items.length; i++) {
      const item = items[Math.floor(next() * items.length)]
      sum += item.sum
      n += item.n
    }
    return sum / n
  }).sort()
  return [means[Math.floor(resamples * 0.025)], means[Math.ceil(resamples * 0.975) - 1]]
}

/** 원본에서 배너로 확인된 판마다의 차이 */
export function originalRounds() {
  const rows = timeline(calibration)
  return calibration.flatMap((round, i) => (round.evidence === 'banner' ? [against(score([round], [rows[i]], 1, 'trend'))] : []))
}

export function verdict([low, high]) {
  if (low > 0) return '기본 확률보다 나쁨'
  return high < 0 ? '기본 확률보다 나음' : '차이가 있다고 할 수 없음'
}

async function simulate() {
  const parts = await Promise.all(
    Array.from(
      { length: WORKERS },
      (_, part) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), { workerData: { part } })
          worker.once('message', resolve)
          worker.once('error', reject)
        }),
    ),
  )
  return Array.from({ length: SHOES }, (_, index) => parts[index % WORKERS][Math.floor(index / WORKERS)])
}

const signed = (value) => `${value < 0 ? '-' : '+'}${Math.abs(value).toFixed(5)}`
const range = ([low, high]) => `95% 구간 ${signed(low)} ~ ${signed(high)}`

async function main() {
  const started = performance.now()
  const shoes = await simulate()
  const n = shoes.reduce((sum, shoe) => sum + shoe.rounds, 0)
  const prior = shoes.reduce((sum, shoe) => sum + shoe.prior, 0) / n
  const share = (k) => ((shoes.reduce((sum, shoe) => sum + shoe.wins[k], 0) / n) * 100).toFixed(2)

  console.log(`모의 슈 ${SHOES}개, ${n}판 (시드 ${SEED}). 점수는 브라이어 점수이며 작을수록 좋다. 차이가 양수면 기본 확률보다 나쁘다.`)
  console.log(`나온 결과: 뱅커 ${share(0)}%, 플레이어 ${share(1)}%, 타이 ${share(2)}% (기본 확률 ${base.map((p) => (p * 100).toFixed(2)).join(', ')})`)
  console.log(`  기본 확률    ${prior.toFixed(5)}`)
  for (const [key, name] of [['trend', '직전 결과별'], ['shoe', '카드 구성별']]) {
    const items = shoes.map((shoe) => shoe[key])
    const found = interval(items)
    console.log(`  ${name}  ${(prior + meanOf(items)).toFixed(5)}  차이 ${signed(meanOf(items))}, ${range(found)} (슈 단위) → ${verdict(found)}`)
  }

  const original = originalRounds()
  const found = interval(original)
  const worse = shoes.filter(({ window }) => window.sum / window.n >= meanOf(original)).length
  console.log(`\n원본 한 슈의 ${original.length}판, 직전 결과별`)
  console.log(`  차이 ${signed(meanOf(original))}, ${range(found)} (판 단위) → ${verdict(found)}`)
  console.log(`  모의 슈의 같은 자리(11~44판)에서 이만큼 이상 나빴던 슈: ${SHOES}개 중 ${worse}개 (${((worse / SHOES) * 100).toFixed(1)}%)`)
  console.log(`\n걸린 시간 ${((performance.now() - started) / 1000).toFixed(1)}초`)
}

if (!isMainThread && workerData?.part !== undefined) {
  const results = []
  for (let index = workerData.part; index < SHOES; index += WORKERS) results.push(scoreShoe(index))
  parentPort.postMessage(results)
} else if (import.meta.main) await main()
