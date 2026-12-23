// 인식 회귀 시험 보고서 (P3-R1-T5). 영상은 저장소에 없으므로 가지고 있는 컴퓨터에서만 실행한다.
// 실행: npm run vision:report -- <영상 폴더>   (Node 24, ffmpeg 필요)
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { runVision } from './lib/visionRun.ts'
import type { Truth } from './lib/visionRun.ts'

const folder = process.argv[2]
if (!folder) throw new Error('사용법: npm run vision:report -- <영상 폴더>')
const fixtures = join(import.meta.dirname, '../fixtures')
const truths = readdirSync(fixtures, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.json'))
  .map((path) => ({ path, truth: JSON.parse(readFileSync(join(fixtures, path), 'utf8')) as Truth }))

const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const PURPOSE = { calibration: '색 기준을 맞춘 영상. 정확도의 근거가 아님', check: '확인용 영상' }
let failed = false
let ran = 0

for (const purpose of ['calibration', 'check'] as const) {
  const group = truths.filter(({ truth }) => truth.purpose === purpose)
  console.log(`\n# ${PURPOSE[purpose]}: ${group.length}개`)
  if (purpose === 'check' && group.length === 0) console.log('확인용 영상이 없어 정확도를 말할 수 없습니다 (H-02).')
  for (const { path, truth } of group) {
    const video = join(folder, truth.video.file)
    if (!existsSync(video)) {
      console.log(`${path}: 영상이 없어 건너뜀`)
      continue
    }
    ran += 1
    console.log(`\n## ${path}`)
    console.log('| 조건 | 읽은 장면 | 집계 | 대로 | 중국점 | 問路 | 자동 기록 | 틀린 판 | 빠진 판 | 확인 요청 | 틀린 페어 | 기록까지(가운데/최대) |')
    console.log('|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const { variant, frame, record } of await runVision(video, truth)) {
      const cells = [
        variant,
        percent(frame.usable),
        percent(frame.counts),
        percent(frame.main),
        percent(frame.derived),
        percent(frame.askRoad),
        `${record.automatic}판`,
        record.wrong.length === 0 ? '0' : `${record.wrong.length} (${record.wrong.join(', ')}번째)`,
        String(record.missing),
        `${record.holds.length} (${percent(record.holdRate)})${record.holds.map((hold) => ` ${hold.at}초 ${hold.reason}`).join(',')}`,
        `${record.wrongPairs.length}/${record.automatic}${record.wrongPairs.length > 0 ? ` (${record.wrongPairs.join(', ')}번째)` : ''}`,
        `${record.delay.middle.toFixed(1)}초/${record.delay.longest.toFixed(1)}초`,
      ]
      console.log(`| ${cells.join(' | ')} |`)
      if (record.wrong.length > 0 || record.automatic === 0) failed = true
    }
  }
}
if (ran === 0) throw new Error(`${folder}에 정답과 맞는 영상이 없습니다.`)
if (failed) process.exitCode = 1
