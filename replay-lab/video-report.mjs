// 녹화본을 2초마다 읽어 정답과 비교한다. 영상은 저장소에 없으므로 가지고 있는 컴퓨터에서만 실행한다. 화면은 저장하지 않고 결과만 적는다.
// 사용법: node replay-lab/video-report.mjs <영상 폴더> (ffmpeg 필요)
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import fixture from '../fixtures/evolution-speed-mobile/shoe-01.json' with { type: 'json' }
import { eachFrame } from '../scripts/lib/videoFrames.ts'
import { calibration, filename, findArea, readEvolution } from './engine.mjs'
import { additions, newRound } from './logic.js'

const INTERVAL = 2
/** 구간마다 ffmpeg이 하나씩 뜬다. 이 프로그램까지 프로세스 3개다. */
const PARTS = 2
/** 결과가 나온 뒤 대로에 그려질 때까지 봐주는 시간(초). 정답 시각의 오차도 여기에 든다. */
const LATE = 6
const EARLY = 1

const attempt = (action) => {
  try {
    return { seen: action() }
  } catch (error) {
    return { hold: error.message }
  }
}

/** 한 구간을 복기실처럼 읽는다. 위치는 한 번만 찾고, 기록 없이 읽은 값과 지금까지의 기록에 이어 읽은 값을 함께 남긴다. */
async function readPart({ video, start, seconds }) {
  const { width, height } = fixture.video
  const readings = []
  let area = null
  let history = ''
  await eachFrame(video, { crop: { x: 0, y: 0, width, height }, start, seconds, fps: 1 / INTERVAL }, (frame, label) => {
    // ffmpeg의 fps 여과기는 간격의 가운데 직전 장면을 고른다.
    const at = label + INTERVAL / 2
    const alone = attempt(() => readEvolution(frame, (area ??= findArea(frame)), []))
    const next = area ? attempt(() => additions(history, readEvolution(frame, area, [...history].map((outcome) => newRound(outcome))))) : alone
    readings.push({ at, alone, next })
    history += next.seen ?? ''
  })
  return readings
}

/** 구간마다 읽은 값을 차례로 이어 정답과 비교한다. truth는 { outcome, time }의 배열이며 time은 결과가 나온 시각(초)이다. */
export function judge(parts, truth) {
  const answer = truth.map(({ outcome }) => outcome).join('')
  const wrong = []
  const holds = []
  const jumps = []
  const broken = []
  let right = 0
  let history = ''
  for (const part of parts) {
    let own = ''
    for (const { at, alone, next } of part) {
      if (alone.seen === undefined) holds.push({ at, reason: alone.hold })
      else {
        const least = truth.filter(({ time }) => (time ?? 0) <= at - LATE).length
        const most = truth.filter(({ time }) => (time ?? 0) <= at + EARLY).length
        const { length } = alone.seen
        if (answer.startsWith(alone.seen) && length >= least && length <= most) right += 1
        else wrong.push({ at, seen: alone.seen })
      }
      // 기록이 있어야 읽히는 화면(밀린 대로, 여러 타이)도 있으므로, 기록 없이 읽힌 장면에서만 두 값을 견준다.
      const joined = next.seen === undefined ? undefined : own + next.seen
      if (alone.seen !== undefined && joined !== alone.seen) broken.push({ at, alone: alone.seen, next: joined ?? next.hold })
      if (!next.seen) continue
      // 구간의 첫 판독은 앞 구간의 기록에 이어 붙인다.
      const extra = own ? attempt(() => next.seen) : attempt(() => additions(history, next.seen))
      own = joined
      if (extra.seen === undefined) broken.push({ at, alone: next.seen, next: extra.hold })
      else {
        if (history && extra.seen.length > 1) jumps.push({ at, added: extra.seen })
        history += extra.seen
      }
    }
  }
  return {
    frames: parts.flat().length,
    right,
    wrong,
    holds,
    history,
    jumps,
    broken,
    extra: [...history].filter((outcome, index) => outcome !== answer[index]).length,
    missing: Math.max(0, answer.length - history.length),
  }
}

async function main(folder) {
  if (!folder) throw new Error('사용법: node replay-lab/video-report.mjs <영상 폴더>')
  const video = join(folder, filename)
  if (!existsSync(video)) throw new Error(`${folder}에 ${filename} 파일이 없어 잴 수 없습니다. 영상은 저장소에 넣지 않으므로 영상이 있는 폴더를 적으세요.`)

  const began = performance.now()
  // 장면 간격이 구간 경계에서 어긋나지 않게 자른다.
  const seconds = Math.ceil(fixture.video.durationSeconds / PARTS / INTERVAL) * INTERVAL
  const parts = await Promise.all(
    Array.from({ length: PARTS }, (_, part) => new Promise((done, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { replayPart: { video, start: part * seconds, seconds } } })
      worker.once('message', done)
      worker.once('error', fail)
    })),
  )
  const report = judge(parts, calibration)
  console.log(`${filename} · ${INTERVAL}초 간격 ${report.frames}장면 · ${((performance.now() - began) / 1000).toFixed(0)}초 걸림`)
  console.log(`맞음 ${report.right} · 틀림 ${report.wrong.length} · 보류 ${report.holds.length}`)
  for (const { at, seen } of report.wrong) console.log(`  틀림 ${at}초: ${seen}`)
  for (const [reason, holds] of Map.groupBy(report.holds, ({ reason }) => reason)) {
    console.log(`  보류 ${holds.length} · ${reason}\n    ${holds.map(({ at }) => at).join(', ')}초`)
  }
  console.log(`차례로 읽은 기록 ${report.history.length}판 · 빠진 판 ${report.missing} · 잘못 넣은 판 ${report.extra} · 잇지 못한 장면 ${report.broken.length}`)
  for (const { at, added } of report.jumps) console.log(`  한 번에 ${added.length}판 ${at}초: ${added}`)
  for (const { at, alone, next } of report.broken) console.log(`  잇지 못함 ${at}초: 화면 ${alone} / 기록 ${next}`)
  if (report.wrong.length + report.extra + report.missing + report.broken.length > 0 || report.right === 0) process.exitCode = 1
}

if (!isMainThread && workerData?.replayPart) parentPort.postMessage(await readPart(workerData.replayPart))
else if (import.meta.main) {
  await main(process.argv[2]).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
