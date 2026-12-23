// 녹화 영상 회귀 시험. 영상은 저장소에 넣지 않으므로 영상 폴더를 알려 준 컴퓨터에서만 실행한다.
// 실행: VISION_VIDEOS=<영상 폴더> npx vitest run packages/vision/src/regression.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runVision } from '../../../scripts/lib/visionRun.ts'
import type { Truth } from '../../../scripts/lib/visionRun.ts'

const FIXTURES = ['evolution-speed-mobile/shoe-01.json']
const folder = process.env.VISION_VIDEOS

describe.each(FIXTURES)('%s', (path) => {
  const truth = JSON.parse(readFileSync(join(import.meta.dirname, '../../../fixtures', path), 'utf8')) as Truth
  const video = folder ? join(folder, truth.video.file) : null
  const missing = !video || !existsSync(video)

  it.skipIf(missing)(`${missing ? '(영상이 없어 건너뜀) ' : ''}원본과 화질 저하에서 잘못 기록한 판과 빠진 판이 없다`, async () => {
    for (const { variant, record } of await runVision(video ?? '', truth, ['원본', '화질 저하'])) {
      expect(record.automatic, variant).toBe(truth.rounds.filter((round) => round.verified).length)
      expect({ wrong: record.wrong, wrongPairs: record.wrongPairs, missing: record.missing }, variant).toEqual({ wrong: [], wrongPairs: [], missing: 0 })
      expect(record.holdRate, variant).toBeLessThanOrEqual(0.05)
    }
  }, 300_000)
})
