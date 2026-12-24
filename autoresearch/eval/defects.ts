// 고정 평가 1. 코드 검토에서 재현한 문제가 몇 개 풀렸는지 정식 시험으로 센다.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const FILES = [
  'apps/web/src/android/androidApp.test.ts',
  'apps/web/src/sw.test.ts',
  'apps/web/src/capture/captureSession.test.ts',
  'apps/web/src/state/recorder.test.ts',
  'apps/web/src/sync/syncEngine.test.ts',
  'packages/vision/src/decodeBigRoad.test.ts',
]
const DEFECTS = [
  '화면을 다시 고르다 취소해도 쓰던 캡처가 끊긴 것을 알린다',
  '화면을 다시 고르는 사이 쓰던 캡처가 끝나면 그 캡처에만 알리고 새 캡처는 끄지 않는다',
  '되돌린 배포를 다시 받다가 실패해도 지금 쓰는 버전의 파일은 지우지 않는다',
  '승패를 잘못 적은 판을 화면대로 고치면 화면에 보이는 페어도 함께 옮긴다',
  '기록에 빠진 타이를 화면대로 넣을 때 다른 판의 페어를 타이에 붙이지 않는다',
  '읽지 못한 동안 적은 판을 옮기는 사이에 다음 판을 적어도 슈가 둘로 늘거나 기록하던 슈가 닫히지 않는다',
  '숨긴 슈가 남은 판을 저장하기 전에 완전히 지워져도 저장 실패로 알리지 않는다',
  '서버를 예전 시점으로 복구했어도 이어 적은 판이 올라가고, 끝난 것처럼 되풀이하지 않는다',
  '서버의 슈가 이 앱이 모르는 새 형식이어도 이어 적은 판이 올라간다',
  '긴 줄이 여러 번 나온 슈도 되돌린다',
]

const folder = mkdtempSync(join(tmpdir(), 'rsi-'))
const output = join(folder, 'result.json')
spawnSync('npx', ['vitest', 'run', ...FILES, '--reporter=json', `--outputFile=${output}`], { stdio: 'ignore' })
const report = JSON.parse(readFileSync(output, 'utf8')) as { testResults: Array<{ assertionResults: Array<{ title: string; status: string }> }> }
rmSync(folder, { recursive: true })
const results = report.testResults.flatMap((file) => file.assertionResults)
const passed = DEFECTS.filter((title) => results.some((one) => one.title === title && one.status === 'passed'))
/** 원래 통과하던 시험이 깨진 것. 하나라도 있으면 점수를 인정하지 않는다. */
const broken = results.filter((one) => one.status === 'failed' && !DEFECTS.includes(one.title)).map((one) => one.title)
console.log(JSON.stringify({ score: passed.length / DEFECTS.length, wrong: broken.length, passed: passed.length, all: DEFECTS.length, left: DEFECTS.filter((title) => !passed.includes(title)), broken }))
