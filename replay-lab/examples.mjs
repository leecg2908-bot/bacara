// 연습용 자료를 만든다. 사용법: npm run replay:examples (ffmpeg 필요) → replay-lab/backup.json, replay-lab/dist/demo.webm
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { shoesToJson } from '@scoreboard/core'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { drawPanel, placeInScreen, roundsOf } from '@scoreboard/vision/testing'
import fixture from '../fixtures/evolution-speed-mobile/shoe-01.json' with { type: 'json' }

/** 원본 기록의 앞 count판까지 그린 640×360 합성 화면 */
export function screenOf(count) {
  const rounds = fixture.rounds.slice(0, count).map((round, index) => ({ ...round, id: String(index) }))
  return placeInScreen(drawPanel(rounds, SCREEN_PROFILES[0]), { width: 640, height: 360 }, { x: 24, y: 140 }).frame
}

/** 41~44판의 누적 화면을 2초씩 보여 주는 영상을 만든다. */
export function writeDemo(path) {
  const input = Buffer.concat([41, 42, 43, 44].flatMap((count) => new Array(10).fill(Buffer.from(screenOf(count).data))))
  const options = '-v error -f rawvideo -pix_fmt rgba -s 640x360 -r 5 -i - -c:v libvpx-vp9 -lossless 1 -pix_fmt yuv420p -an -y'.split(' ')
  const { status, stderr } = spawnSync('ffmpeg', [...options, path], { input })
  if (status !== 0) throw new Error(stderr?.toString() || 'ffmpeg이 필요합니다.')
}

const shoe = (text, number) => ({
  id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  title: `시험 슈 ${number}`, status: 'closed', startedAt: 1000, updatedAt: 80_000, revision: 0, schemaVersion: 1,
  rounds: roundsOf(text).map((round, index) => ({ ...round, source: 'confirmed', recordedAt: (index + 1) * 1000 })),
})

if (import.meta.main) {
  writeFileSync(join(import.meta.dirname, 'backup.json'), shoesToJson([shoe('PBTBP', 1), shoe('BBPPPBTBp', 2)]))
  mkdirSync(join(import.meta.dirname, 'dist'), { recursive: true })
  writeDemo(join(import.meta.dirname, 'dist/demo.webm'))
}
