// ffmpeg이 있는 컴퓨터에서만 실행한다. 장면마다 밝기가 다른 영상을 만들어 장면 수·시각·자르기·끝 장면 유실을 확인한다.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { FrameImage } from '@scoreboard/vision'
import { eachFrame } from './videoFrames.ts'

const missing = spawnSync('ffmpeg', ['-version']).status !== 0
const skipNote = missing ? '(ffmpeg이 없어 건너뜀) ' : ''

const FPS = 10
const SECONDS = 2
/** 장면 N의 밝기 단계. 한 단계는 RGB로 약 11.6이라 부호화 잡음(±3)과 섞이지 않는다. */
const STEP = 10
const folder = missing ? null : mkdtempSync(join(tmpdir(), 'video-frames-'))
afterAll(() => {
  if (folder) rmSync(folder, { recursive: true, force: true })
})

/** 왼쪽 절반은 검정, 오른쪽 절반은 장면 번호 N에 따라 밝아지는 64×48 영상 */
function makeVideo(): string {
  const video = join(folder!, 'ramp.mp4')
  const source = `color=c=black:size=64x48:rate=${FPS}:duration=${SECONDS}`
  const ramp = `geq=lum='if(gte(X,32),16+${STEP}*N,16)':cb=128:cr=128`
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-vf', ramp, '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4', '-qscale:v', '1', '-g', '5', video])
  return video
}

/** 붉은 값이 장면 번호인 초당 30장, 8초 영상. 장면을 드물게 읽을 때 어느 장면을 골랐는지 안다. */
function makeClock(): string {
  const video = join(folder!, 'clock.mkv')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:size=16x16:rate=30:duration=8', '-vf', 'format=gbrp,geq=r=N:g=0:b=0', '-c:v', 'ffv1', video])
  return video
}

/** 영상의 한계 범위(16~235) 밝기를 RGB로 옮긴 값 */
const grayOf = (step: number) => Math.round(((STEP * step) / 219) * 255)
/** 블록 부호화의 경계 번짐을 피해 오른쪽 안쪽에서 읽는다. */
const rightGray = (image: FrameImage, x: number, y = 24) => image.data[(y * image.width + x) * 4] ?? -1

describe.skipIf(missing)(`${skipNote}ffmpeg 장면 읽기`, () => {
  it('장면 수가 정확하고 꼬리 장면이 조용히 버려지지 않는다', async () => {
    const video = makeVideo()
    const frames: Array<{ image: FrameImage; at: number }> = []
    await eachFrame(video, { crop: { x: 0, y: 0, width: 64, height: 48 }, start: 0, seconds: SECONDS, fps: FPS }, (image, at) => frames.push({ image, at }))

    expect(frames).toHaveLength(SECONDS * FPS)
    expect(frames.every(({ image }) => image.width === 64 && image.height === 48 && image.data.length === 64 * 48 * 4)).toBe(true)
    expect(frames.map(({ at }) => at)).toEqual(frames.map((_, index) => (index + 0.5) / FPS))
    // 장면마다 밝기가 한 단계씩 밝아진다. 마지막 장면이 진짜 마지막 장면(N=19)이다.
    for (const [index, { image }] of frames.entries()) {
      expect(Math.abs(rightGray(image, 48) - grayOf(index)), `${index}번째 장면`).toBeLessThanOrEqual(5)
    }
  }, 30_000)

  it('-ss 고속 시킹으로 시작해도 알린 시각과 실제 장면이 어긋나지 않는다', async () => {
    const video = makeVideo()
    const frames: Array<{ image: FrameImage; at: number }> = []
    await eachFrame(video, { crop: { x: 0, y: 0, width: 64, height: 48 }, start: 1, seconds: 1, fps: FPS }, (image, at) => frames.push({ image, at }))

    expect(frames).toHaveLength(FPS)
    for (const [index, { image, at }] of frames.entries()) {
      expect(at, `${index}번째 장면`).toBe(1 + (index + 0.5) / FPS)
      // at 시각에 보이던 장면 번호는 at × FPS를 내린 값이다. 키프레임 단위로만 시킹했다면 N이 5 이상 어긋난다.
      expect(Math.abs(rightGray(image, 48) - grayOf(Math.floor(at * FPS))), `${index}번째 장면`).toBeLessThanOrEqual(5)
    }
  }, 30_000)

  it('영상보다 드물게 읽어도 알린 시각의 장면을 넘기고, 이어지는 구간과 겹치지 않는다', async () => {
    const video = makeClock()
    for (const interval of [2, 0.5]) {
      const shown: Array<{ at: number; real: number }> = []
      for (const start of [0, 4]) {
        await eachFrame(video, { crop: { x: 0, y: 0, width: 16, height: 16 }, start, seconds: 4, fps: 1 / interval }, (image, at) => shown.push({ at, real: (image.data[0] ?? -1) / 30 }))
      }
      expect(shown.map(({ at }) => at), `${interval}초 간격`).toEqual(Array.from({ length: 8 / interval }, (_, index) => (index + 0.5) * interval))
      // 장면은 바뀔 때까지 화면에 남으므로, 알린 시각은 그 장면이 나온 뒤 한 장(1/30초) 안이다.
      for (const { at, real } of shown) {
        expect(at - real, `${interval}초 간격 ${at}초`).toBeGreaterThanOrEqual(0)
        expect(at - real, `${interval}초 간격 ${at}초`).toBeLessThan(1 / 30 + 1e-9)
      }
    }
  }, 30_000)

  it('자른 부분의 화소만 잘려 나온다', async () => {
    const video = makeVideo()
    const frames: FrameImage[] = []
    await eachFrame(video, { crop: { x: 32, y: 0, width: 32, height: 48 }, start: 0, seconds: 0.5, fps: FPS }, (image) => frames.push(image))

    expect(frames).toHaveLength(FPS / 2)
    for (const [index, image] of frames.entries()) {
      expect(image.width * image.height * 4).toBe(image.data.length)
      // 잘린 그림은 전부 밝은 오른쪽 절반이다. 왼쪽(검정)이 섞였으면 자르는 자리가 틀린 것이다.
      expect(Math.abs(rightGray(image, 16) - grayOf(index)), `${index}번째 장면`).toBeLessThanOrEqual(5)
    }
  }, 30_000)
})
