// P0 시험용. 녹화 영상에서 로드를 읽어 정답과 비교한다. 화면 내용은 저장하지 않고 판 결과와 횟수만 출력한다.
// 실행: node scripts/p0/read-video.ts <영상 파일> [정답 JSON]
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Winner } from '@scoreboard/core'
import { initialCandidates, matchingExtensions, sameAsk, sameBig, sameCounts, sameDerived } from './match.ts'
import { PANEL, glyphs, readPanel } from './readPanel.ts'
import type { DigitTemplates, Panel, PanelReading } from './readPanel.ts'
import { drawBoard } from './roads.ts'

interface Truth {
  video: { durationSeconds: number }
  finalCounts: { total: number; banker: number; player: number; tie: number }
  rounds: Array<{ index: number; winner: Winner; resultAt: number | null; evidence: string; verified: boolean }>
}

const FPS = 2
const PARTS = 6
const STABLE_FRAMES = 3
const HOLD_AFTER_SECONDS = 5
/** 숫자 견본을 뽑은 시각과 눈으로 읽은 값. 이 시각 뒤의 구간은 견본을 만드는 데 쓰지 않았다. */
const DIGIT_SAMPLES = [
  { at: 60, total: 12, player: 9, banker: 3, tie: 0 },
  { at: 130, total: 15, player: 10, banker: 5, tie: 0 },
  { at: 180, total: 17, player: 11, banker: 5, tie: 1 },
  { at: 205, total: 18, player: 12, banker: 5, tie: 1 },
  { at: 230, total: 19, player: 12, banker: 6, tie: 1 },
  { at: 365, total: 24, player: 13, banker: 10, tie: 1 },
  { at: 420, total: 26, player: 15, banker: 10, tie: 1 },
  { at: 520, total: 30, player: 17, banker: 12, tie: 1 },
] as const
const HOLDOUT_FROM = 521

const [videoPath, truthPath = join(import.meta.dirname, '../../fixtures/evolution-speed-mobile/shoe-01.json')] = process.argv.slice(2)
if (!videoPath) throw new Error('사용법: node scripts/p0/read-video.ts <영상 파일> [정답 JSON]')
const truth = JSON.parse(readFileSync(truthPath, 'utf8')) as Truth
const answer = truth.rounds.map((round) => round.winner)

function readPart(start: number, seconds: number): Promise<Panel[]> {
  return new Promise((done, fail) => {
    const { x, y, width, height } = PANEL
    const filter = `fps=${FPS}:start_time=0,crop=${width}:${height}:${x}:${y}`
    const args = ['-v', 'error', '-ss', String(start), '-t', String(seconds), '-i', videoPath as string]
    const child = spawn('ffmpeg', [...args, '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.pipe(process.stderr)
    child.on('error', fail)
    child.on('close', (code) => {
      if (code !== 0) return fail(new Error(`ffmpeg 종료 코드 ${code}`))
      const all = Buffer.concat(chunks)
      const size = width * height * 3
      done(
        Array.from({ length: Math.floor(all.length / size) }, (_, index) => ({
          // fps 여과기는 간격의 처음이 아니라 가운데에 보이던 장면을 고른다.
          at: start + (index + 0.5) / FPS,
          pixels: all.subarray(index * size, (index + 1) * size),
        })),
      )
    })
  })
}

const partSeconds = Math.ceil(truth.video.durationSeconds / PARTS)
const panels = (await Promise.all(Array.from({ length: PARTS }, (_, part) => readPart(part * partSeconds, partSeconds)))).flat()

const templates: DigitTemplates = DIGIT_SAMPLES.flatMap((sample) => {
  const panel = panels.find((candidate) => Math.floor(candidate.at * FPS) === sample.at * FPS)
  if (!panel) throw new Error(`${sample.at}초 장면이 없습니다.`)
  return (['total', 'player', 'banker', 'tie'] as const).flatMap((area) => {
    const digits = String(sample[area])
    const found = glyphs(panel, area)
    if (found.length !== digits.length) throw new Error(`${sample.at}초 ${area}: 숫자 ${digits.length}개를 기대했으나 ${found.length}개`)
    return found.map((glyph, index) => ({ digit: Number(digits[index]), glyph }))
  })
})
const readings = panels.map((panel) => readPanel(panel, templates))

// ---- 1. 장면마다 읽은 값을 정답과 비교한다. 정답의 몇 판째 화면인지는 집계 숫자로 찾는다.

const boards = answer.map((_, index) => drawBoard(answer.slice(0, index + 1)))
const percent = (part: number, whole: number) => (whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`)
const line = (name: string, right: number, whole: number) => console.log(`  ${name}: ${right}/${whole} (${percent(right, whole)})`)

function perFrame(title: string, frames: PanelReading[]) {
  const counted = frames.filter((reading) => reading.counts)
  const placed = counted.flatMap((reading) => {
    const board = boards[(reading.counts?.total ?? 0) - 1]
    return board ? [{ reading, board }] : []
  })
  console.log(`\n[${title}] 장면 ${frames.length}개, 집계를 읽은 장면 ${counted.length}개 (${percent(counted.length, frames.length)})`)
  line('집계 숫자가 정답과 같음', placed.filter(({ reading, board }) => sameCounts(board, reading.counts)).length, counted.length)
  line('대로가 정답과 같음', placed.filter(({ reading, board }) => sameBig(board, reading.big)).length, placed.length)
  line('중국점 3개가 정답과 같음', placed.filter(({ reading, board }) => sameDerived(board, reading.derived)).length, placed.length)
  line('問路가 정답과 같음', placed.filter(({ reading, board }) => sameAsk(board, reading.ask)).length, placed.length)
}
perFrame('전체', readings)
perFrame(`숫자 견본을 만든 뒤의 구간, ${HOLDOUT_FROM}초부터`, readings.filter((reading) => reading.at >= HOLDOUT_FROM))

// ---- 2. 구슬판

const visible = readings.filter((reading) => reading.counts && reading.bead.every((winner) => winner !== null))
const firstSix = visible.filter((reading) => reading.bead.join() === answer.slice(0, 6).join())
console.log(`\n[구슬판] 6칸이 모두 보인 장면 ${visible.length}개 중 첫 6판을 보여 준 장면 ${firstSix.length}개. 읽을 수 있는 판 6/${answer.length}`)

// ---- 3. TRD 6.3의 대조 규칙으로 처음부터 끝까지 기록한다.

const signature = ({ big, counts, derived }: PanelReading) =>
  JSON.stringify([[...big].map(([key, cell]) => [key, cell.winner, cell.tie]), counts, Object.values(derived).map((cells) => [...cells])])

function track(checks: { counts: boolean; derived: boolean }) {
  let ledger: Winner[] | null = null
  let connected = 0
  let connectedAt = 0
  let previous = ''
  let streak = 0
  let troubleSince: number | null = null
  let holding = false
  const added: Array<{ at: number; count: number }> = []
  const holds: Array<{ at: number; candidates: number }> = []
  let covered = 0

  for (const reading of readings) {
    const now = signature(reading)
    streak = now === previous ? streak + 1 : 1
    previous = now
    if (streak < STABLE_FRAMES || reading.big.size === 0) continue
    if (!ledger) {
      const candidates = initialCandidates(reading, checks)
      const [only] = candidates
      if (candidates.length === 1 && only) {
        ledger = only
        connected = only.length
        connectedAt = reading.at
      }
      continue
    }
    const candidates = matchingExtensions(ledger, reading, checks)
    const [only] = candidates
    if (candidates.length === 1 && only) {
      if (only.length > 0) added.push({ at: reading.at, count: only.length })
      ledger = [...ledger, ...only]
      troubleSince = null
      holding = false
      continue
    }
    const seen = reading.counts?.total ?? [...reading.big.values()].length
    if (candidates.length === 0 && (reading.counts === null || seen < ledger.length)) {
      covered += 1
      continue
    }
    troubleSince ??= reading.at
    if (!holding && (candidates.length > 1 || reading.at - troubleSince >= HOLD_AFTER_SECONDS)) {
      holds.push({ at: reading.at, candidates: candidates.length })
      holding = true
    }
  }
  return { ledger: ledger ?? [], connected, connectedAt, added, holds, covered }
}

let failed = false
for (const [name, checks] of [
  ['대로 + 집계 + 중국점', { counts: true, derived: true }],
  ['대로만 (비교용)', { counts: false, derived: false }],
] as const) {
  const { ledger, connected, connectedAt, added, holds, covered } = track(checks)
  const wrong = ledger.filter((winner, index) => winner !== answer[index]).length
  const automatic = truth.rounds.slice(connected, ledger.length)
  const verified = automatic.filter((round) => round.verified)
  const right = verified.filter((round) => ledger[round.index - 1] === round.winner)
  const missing = answer.length - ledger.length
  console.log(`\n[자동 기록: ${name}]`)
  console.log(`  ${connectedAt}초에 ${connected}판으로 연결, 이후 ${ledger.length - connected}판 추가 (${added.length}번에 나눠), 빠진 판 ${missing}`)
  console.log(`  정답과 다른 판 ${wrong}. 배너로 확인된 판 중 일치 ${right.length}/${verified.length}`)
  console.log(`  확인 요청 ${holds.length}번${holds.map((hold) => ` (${hold.at}초, 후보 ${hold.candidates}개)`).join('')}, 가려져서 넘긴 장면 ${covered}개`)
  const delays = added.flatMap(({ at }, index) => {
    const upTo = connected + added.slice(0, index + 1).reduce((sum, item) => sum + item.count, 0)
    const resultAt = truth.rounds[upTo - 1]?.resultAt
    return resultAt == null ? [] : [at - resultAt]
  })
  delays.sort((a, b) => a - b)
  if (delays.length > 0) {
    console.log(`  배너가 나온 뒤 기록까지: 가운데값 ${delays[Math.floor(delays.length / 2)]?.toFixed(2)}초, 가장 늦은 경우 ${delays.at(-1)?.toFixed(2)}초`)
  }
  if (checks.counts && (wrong > 0 || missing > 0)) failed = true
}
if (failed) process.exitCode = 1
