// 녹화 영상 회귀 시험. 영상은 저장소에 넣지 않으므로 영상 폴더를 알려 준 컴퓨터에서만 실행한다.
// 실행: VISION_VIDEOS=<영상 폴더> npx vitest run packages/vision/src/regression.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { eachFrame } from '../../../scripts/lib/videoFrames.ts'
import { runVision } from '../../../scripts/lib/visionRun.ts'
import type { Truth } from '../../../scripts/lib/visionRun.ts'
import { firstCandidates } from './crossCheck.ts'
import { locatePanel } from './locatePanel.ts'
import { cropPanel } from './panel.ts'
import { SCREEN_PROFILES } from './profiles/index.ts'
import { readBoard } from './readBoard.ts'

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

  it.skipIf(missing)(`${missing ? '(영상이 없어 건너뜀) ' : ''}전체 화면에서 로드 판을 찾아 바로 읽는다`, async () => {
    const profile = SCREEN_PROFILES.find((one) => one.id === truth.profileId)
    if (!profile) throw new Error('프로필이 없습니다.')
    const { width, height } = truth.video
    const winners = truth.rounds.map((round) => round.winner)
    for (const start of [70, 200, 330, 480, 620, 800]) {
      await eachFrame(video ?? '', { crop: { x: 0, y: 0, width, height }, start, seconds: 1, fps: 1 }, (image) => {
        for (const scale of [0.7, 1, 1.5]) {
          const frame = scale === 1 ? image : cropPanel(image, { x: 0, y: 0, width: 1, height: 1 }, { width: Math.round(width * scale), height: Math.round(height * scale) })
          const region = locatePanel(frame, profile)
          const first = region && firstCandidates(readBoard(frame, region, profile), profile)
          const label = `${start}초 ${scale}배`
          expect(first, label).toMatchObject({ ok: true, status: 'verified' })
          expect(first?.ok && first.candidates, label).toEqual([winners.slice(0, first?.ok ? (first.candidates[0]?.length ?? 0) : 0)])
        }
      })
    }
  }, 60_000)
})
