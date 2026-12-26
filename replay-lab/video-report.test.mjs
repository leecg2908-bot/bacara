import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { drawPanel, placeInScreen, roundsOf } from '@scoreboard/vision/testing'
import fixture from '../fixtures/evolution-speed-mobile/shoe-01.json' with { type: 'json' }
import { judge, readPart } from './video-report.mjs'

// 10초마다 한 판이 나온 영상. 첫 두 판은 녹화 전에 나왔다.
const TRUTH = [...'BPPTB'].map((outcome, index) => ({ outcome, time: index < 2 ? null : (index - 1) * 10 }))
const seen = (at, sequence, added) => ({ at, alone: { seen: sequence }, next: { seen: added } })
const CLEAN = [
  [seen(1, 'BP', 'BP'), seen(13, 'BPP', 'P'), seen(15, 'BPP', '')],
  [seen(23, 'BPPT', 'BPPT'), seen(33, 'BPPTB', 'B')],
]

describe('영상 판독 채점', () => {
  it('구간을 나눠 읽어도 한 기록으로 잇는다', () => {
    expect(judge(CLEAN, TRUTH)).toMatchObject({ frames: 5, right: 5, wrong: [], holds: [], history: 'BPPTB', jumps: [], broken: [], extra: 0, missing: 0 })
  })

  it('정답과 다른 순서와, 결과가 나온 때와 맞지 않는 판 수를 틀림으로 센다', () => {
    const readings = [seen(1, 'PP', 'PP'), seen(13, 'BPPTB', ''), seen(33, 'BP', '')]
    expect(judge([readings], TRUTH).wrong.map(({ at }) => at)).toEqual([1, 13, 33])
  })

  it('보류한 장면은 시각과 까닭을 남긴다', () => {
    const hold = { hold: '가려짐' }
    expect(judge([[...CLEAN[0], { at: 17, alone: hold, next: hold }], CLEAN[1]], TRUTH)).toMatchObject({ right: 5, holds: [{ at: 17, reason: '가려짐' }], broken: [] })
  })

  it('기록이 있어야 읽히는 장면도 기록에 잇는다', () => {
    const readings = [seen(1, 'BP', 'BP'), { at: 13, alone: { hold: '여러 순서' }, next: { seen: 'P' } }]
    expect(judge([readings, CLEAN[1]], TRUTH)).toMatchObject({ history: 'BPPTB', holds: [{ at: 13 }], broken: [] })
  })

  it('빠진 판, 겹친 판, 한 번에 들어온 여러 판을 찾는다', () => {
    expect(judge([CLEAN[0]], TRUTH)).toMatchObject({ history: 'BPP', missing: 2 })
    expect(judge([[...CLEAN[0], seen(16, 'BPP', 'P')], []], TRUTH)).toMatchObject({ extra: 1, broken: [{ at: 16 }] })
    expect(judge([[CLEAN[0][0], seen(33, 'BPPTB', 'PTB')]], TRUTH)).toMatchObject({ missing: 0, jumps: [{ at: 33, added: 'PTB' }] })
  })

  it('앞 구간과 이어지지 않는 구간을 찾는다', () => {
    expect(judge([CLEAN[0], [seen(23, 'PPPT', 'PPPT')]], TRUTH)).toMatchObject({ broken: [{ at: 23 }], missing: 2 })
  })
})

const noFfmpeg = spawnSync('ffmpeg', ['-version']).status !== 0

it.skipIf(noFfmpeg)(`${noFfmpeg ? '(ffmpeg이 없어 건너뜀) ' : ''}읽은 값에 그 장면이 보이던 시각을 적는다`, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'replay-report-'))
  try {
    const { width, height } = fixture.video
    const { x, y } = fixture.panel
    // 한 장이 0.5초다. 4초에 다섯째 판이 나온다.
    const input = Buffer.concat(['BPPB', 'BPPBP'].flatMap((code) => {
      const { frame } = placeInScreen(drawPanel(roundsOf(code), SCREEN_PROFILES[0]), { width, height }, { x, y })
      return new Array(8).fill(Buffer.from(frame.data))
    }))
    const video = join(folder, 'clock.mkv')
    const options = `-v error -f rawvideo -pix_fmt rgba -s ${width}x${height} -r 2 -i - -c:v ffv1 -pix_fmt bgr0`.split(' ')
    expect(spawnSync('ffmpeg', [...options, video], { input }).status).toBe(0)

    const read = async (start, seconds) => (await readPart({ video, start, seconds })).map(({ at, alone, next }) => [at, alone.seen, next.seen])
    expect(await read(0, 8)).toEqual([[1, 'BPPB', 'BPPB'], [3, 'BPPB', ''], [5, 'BPPBP', 'P'], [7, 'BPPBP', '']])
    expect(await read(4, 4)).toEqual([[5, 'BPPBP', 'BPPBP'], [7, 'BPPBP', '']])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 60_000)

it('영상이 없으면 까닭을 말하고 끝낸다', () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'video-report.mjs'), join(tmpdir(), '없는-영상-폴더')], { encoding: 'utf8' })
  expect(run.status).toBe(1)
  expect(run.stderr).toContain('파일이 없어 잴 수 없습니다')
})
