import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures')

const WINNERS = ['banker', 'player', 'tie']
const EVIDENCE = ['banner', 'counts', 'initial-road']
const TOP_KEYS = ['profileId', 'purpose', 'video', 'panel', 'finalCounts', 'rounds']
const PURPOSES = ['calibration', 'check']
const PANEL_KEYS = ['x', 'y', 'width', 'height']
const VIDEO_KEYS = ['file', 'width', 'height', 'durationSeconds']
const COUNT_KEYS = ['total', 'banker', 'player', 'tie']
const ROUND_KEYS = ['index', 'winner', 'playerPair', 'bankerPair', 'resultAt', 'evidence', 'verified']
// 허용한 키 안의 문자열에 주소, 금액, 계정 정보가 섞이는 것을 막는다
const FORBIDDEN_VALUE = /https?:|www\.|[a-z0-9-]+\.(com|net|io)\b|@|PHP|KRW|balance|nickname|account|잔액|닉네임|계정|[\\/]/i

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function keyProblems(value: unknown, allowed: string[], where: string): string[] {
  if (!isObj(value)) return [`${where}: 객체가 아님`]
  const keys = Object.keys(value)
  return [
    ...keys.filter((k) => !allowed.includes(k)).map((k) => `${where}: 허용하지 않는 필드 ${k}`),
    ...allowed.filter((k) => !keys.includes(k)).map((k) => `${where}: 필드 없음 ${k}`),
  ]
}

function validate(data: unknown): string[] {
  const problems = keyProblems(data, TOP_KEYS, 'root')
  if (!isObj(data)) return problems
  const { profileId, purpose, video, panel, finalCounts, rounds } = data
  if (!PURPOSES.includes(purpose as string)) problems.push('purpose 값 오류')
  problems.push(...keyProblems(panel, PANEL_KEYS, 'panel'))
  if (isObj(panel) && isObj(video)) {
    const [x, y, width, height] = PANEL_KEYS.map((key) => Number(panel[key]))
    if (!(x! >= 0 && y! >= 0 && width! > 0 && height! > 0 && x! + width! <= Number(video.width) && y! + height! <= Number(video.height))) {
      problems.push('panel: 영상 밖을 가리킴')
    }
  }
  problems.push(...keyProblems(video, VIDEO_KEYS, 'video'), ...keyProblems(finalCounts, COUNT_KEYS, 'finalCounts'))
  if (!isObj(video) || !isObj(finalCounts) || !Array.isArray(rounds)) return [...problems, 'root: 형식 오류']
  for (const text of [profileId, video.file]) {
    if (typeof text !== 'string' || FORBIDDEN_VALUE.test(text)) problems.push(`금지된 문자열 또는 형식: ${String(text)}`)
  }
  const duration = video.durationSeconds
  for (const key of ['width', 'height', 'durationSeconds']) {
    if (typeof video[key] !== 'number') problems.push(`video.${key}: 숫자가 아님`)
  }

  let lastTime = -1
  rounds.forEach((round: unknown, i) => {
    const where = `rounds[${i}]`
    problems.push(...keyProblems(round, ROUND_KEYS, where))
    if (!isObj(round)) return
    const { index, winner, playerPair, bankerPair, resultAt, evidence, verified } = round
    if (index !== i + 1) problems.push(`${where}: 번호가 연속이 아님`)
    if (!WINNERS.includes(winner as string)) problems.push(`${where}: winner 값 오류`)
    for (const pair of [playerPair, bankerPair]) {
      if (pair !== null && typeof pair !== 'boolean') problems.push(`${where}: pair 값 오류`)
    }
    if (!EVIDENCE.includes(evidence as string)) problems.push(`${where}: evidence 값 오류`)
    if (typeof verified !== 'boolean') problems.push(`${where}: verified 값 오류`)
    if (verified === true && evidence !== 'banner') problems.push(`${where}: 배너 근거 없이 verified`)
    if (evidence === 'banner' && resultAt === null) problems.push(`${where}: 배너 근거인데 시각 없음`)
    if (evidence !== 'banner' && resultAt !== null) problems.push(`${where}: 배너 근거가 아닌데 시각 있음`)
    if (evidence === 'initial-road' && i > 0 && (rounds[i - 1] as Obj).evidence !== 'initial-road') {
      problems.push(`${where}: initial-road는 앞부분에만 올 수 있음`)
    }
    if (resultAt === null) return
    if (typeof resultAt !== 'number' || typeof duration !== 'number' || resultAt < 0 || resultAt > duration) {
      problems.push(`${where}: resultAt 범위 오류`)
      return
    }
    if (Math.round(resultAt * 10) / 10 !== resultAt) problems.push(`${where}: resultAt은 소수 첫째 자리`)
    if (resultAt <= lastTime) problems.push(`${where}: 시각이 증가하지 않음`)
    lastTime = resultAt
  })

  if (finalCounts.total !== rounds.length) problems.push('finalCounts.total 불일치')
  for (const winner of WINNERS) {
    const count = rounds.filter((r) => isObj(r) && r.winner === winner).length
    if (finalCounts[winner] !== count) problems.push(`finalCounts.${winner} 불일치`)
  }
  return problems
}

const files = readdirSync(ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((dir) =>
    readdirSync(join(ROOT, dir.name))
      .filter((name) => name.endsWith('.json'))
      .map((name) => join(ROOT, dir.name, name)),
  )

const load = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Obj
/** 같은 영상을 두 번 세거나 색 기준을 맞춘 영상을 확인용으로 다시 세면 정확도가 실제보다 높게 나온다. */
const reusedVideos = (shoes: readonly Obj[]) => {
  const names = shoes.map((shoe) => (shoe.video as Obj).file)
  return names.filter((name, i) => names.indexOf(name) !== i)
}
const SHOE_01 = join(ROOT, 'evolution-speed-mobile/shoe-01.json')

describe('정답 데이터', () => {
  it('파일이 하나 이상 있다', () => {
    expect(files).toContain(SHOE_01)
  })

  it.each(files)('%s 형식이 맞다', (path) => {
    const data = load(path)
    expect(validate(data)).toEqual([])
    expect(data.profileId).toBe(basename(dirname(path)))
  })

  it('영상 하나는 정답 파일 하나에만 쓴다', () => {
    expect(reusedVideos(files.map(load))).toEqual([])
    const shoe = load(SHOE_01)
    expect(reusedVideos([shoe, { ...shoe, purpose: 'check' }])).toEqual(['evolution-speed-baccarat.mp4'])
  })

  it('shoe-01은 마지막 화면의 판 수와 횟수에 일치한다', () => {
    expect(load(SHOE_01).finalCounts).toEqual({ total: 44, banker: 17, player: 26, tie: 1 })
  })
})

describe('검사기는 망가뜨린 입력을 거부한다', () => {
  type Shoe = Obj & { video: Obj; finalCounts: Record<string, number>; rounds: Obj[] }
  // 마지막 판은 배너 근거, 첫 판은 initial-road
  const cases: [string, (s: Shoe) => void, RegExp][] = [
    ['번호가 건너뜀', (s) => { s.rounds.at(-1)!.index = 99 }, /번호가 연속/],
    ['판이 빠짐', (s) => { s.rounds.pop() }, /finalCounts\.total/],
    ['승패가 바뀜', (s) => { const r = s.rounds.at(-1)!; r.winner = r.winner === 'tie' ? 'banker' : 'tie' }, /finalCounts\.tie/],
    ['알 수 없는 승패', (s) => { s.rounds[0]!.winner = 'B' }, /winner 값/],
    ['시각이 거꾸로', (s) => { s.rounds.at(-1)!.resultAt = 1 }, /시각이 증가/],
    ['시각이 영상 밖', (s) => { s.rounds.at(-1)!.resultAt = 9999 }, /resultAt 범위/],
    ['근거 없이 verified', (s) => { s.rounds[0]!.verified = true }, /배너 근거 없이/],
    ['배너인데 시각 없음', (s) => { s.rounds.at(-1)!.resultAt = null }, /시각 없음/],
    ['initial-road가 중간에 옴', (s) => { Object.assign(s.rounds.at(-1)!, { evidence: 'initial-road', resultAt: null, verified: false }) }, /앞부분에만/],
    ['pair가 문자열', (s) => { s.rounds[0]!.playerPair = 'no' }, /pair 값/],
    ['잔액 필드', (s) => { s.balance = 1 }, /허용하지 않는 필드 balance/],
    ['판에 닉네임 필드', (s) => { s.rounds[0]!.nickname = 'x' }, /허용하지 않는 필드 nickname/],
    ['영상에 주소 필드', (s) => { s.video.url = 'x' }, /허용하지 않는 필드 url/],
    ['파일 이름에 주소', (s) => { s.video.file = 'https://example.com/a.mp4' }, /금지된 문자열/],
  ]

  it.each(cases)('%s', (_name, breakIt, expected) => {
    const shoe = load(SHOE_01) as Shoe
    breakIt(shoe)
    expect(validate(shoe).join('\n')).toMatch(expected)
  })
})
