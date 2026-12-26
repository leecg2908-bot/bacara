// 인식 회귀 시험 보고서 (P3-R1-T5)와 확인용 녹화의 누적 결과 (P6-T1.2). 영상은 저장소에 없으므로 가지고 있는 컴퓨터에서만 실행한다.
// 실행: npm run vision:report -- <영상 폴더> [원본]   (Node 24, ffmpeg 필요. "원본"을 붙이면 크기와 화질을 바꾼 시험을 건너뛴다)
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { VARIANTS, runVision } from './lib/visionRun.ts'
import type { Truth } from './lib/visionRun.ts'
import { ROUNDS_NEEDED, sumChecks } from './lib/visionTotals.ts'
import type { CheckRun, ProfileTotal } from './lib/visionTotals.ts'

const [folder, only] = process.argv.slice(2)
if (!folder || (only && only !== '원본')) throw new Error('사용법: npm run vision:report -- <영상 폴더> [원본]')
const fixtures = join(import.meta.dirname, '../fixtures')
const truths = readdirSync(fixtures, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.json'))
  .map((path) => ({ path, truth: JSON.parse(readFileSync(join(fixtures, path), 'utf8')) as Truth }))

const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const PURPOSE = { calibration: '색 기준을 맞춘 영상. 정확도의 근거가 아님', check: '확인용 영상' }
const VERDICT: Record<ProfileTotal['verdict'], string> = {
  pass: '기준을 채움',
  wrong: '틀린 판이 있음. 실험 상태로 둠',
  short: `${ROUNDS_NEEDED.toLocaleString('ko')}판이 안 됨. 실험 상태로 둠`,
}
let failed = false
const runs: CheckRun[] = []
let skipped = 0

for (const purpose of ['calibration', 'check'] as const) {
  const group = truths.filter(({ truth }) => truth.purpose === purpose)
  console.log(`\n# ${PURPOSE[purpose]}: ${group.length}개`)
  if (purpose === 'check' && group.length === 0) console.log('확인용 영상이 없어 정확도를 말할 수 없습니다 (H-02).')
  for (const { path, truth } of group) {
    const video = join(folder, truth.video.file)
    if (!existsSync(video)) {
      console.log(`${path}: 영상이 없어 건너뜀`)
      if (purpose === 'check') skipped += 1
      continue
    }
    console.log(`\n## ${path}`)
    console.log('| 조건 | 읽은 장면 | 집계 | 대로 | 중국점 | 問路 | 자동 기록 | 틀린 판 | 빠진 판 | 확인 요청 | 틀린 페어 | 기록까지(가운데/최대) |')
    console.log('|---|---|---|---|---|---|---|---|---|---|---|---|')
    const reports = await runVision(video, truth, only ? ['원본'] : VARIANTS)
    runs.push({ truth, reports })
    for (const { variant, frame, record } of reports) {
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
        `${record.delay.middle.toFixed(2)}초/${record.delay.longest.toFixed(2)}초`,
      ]
      console.log(`| ${cells.join(' | ')} |`)
      if (record.wrong.length > 0 || record.automatic === 0) failed = true
    }
  }
}
if (runs.length === 0) throw new Error(`${folder}에 정답과 맞는 영상이 없습니다.`)

const totals = sumChecks(runs)
if (totals.length > 0) {
  console.log('\n# 확인용 영상 누적 (원본만, 화면마다 따로)')
  console.log('| 화면 | 영상 | 자동 기록 | 틀린 판 | 빠진 판 | 확인 요청 | 틀린 페어 | 판정 |')
  console.log('|---|---|---|---|---|---|---|---|')
  for (const total of totals) {
    const cells = [total.profileId, `${total.videos}개`, `${total.automatic.toLocaleString('ko')}판`, total.wrong, total.missing, `${total.holds} (${percent(total.holdRate)})`, total.wrongPairs, VERDICT[total.verdict]]
    console.log(`| ${cells.join(' | ')} |`)
  }
  if (skipped > 0) console.log(`영상이 없어 세지 않은 확인용 녹화: ${skipped}개`)
}
if (failed) process.exitCode = 1
