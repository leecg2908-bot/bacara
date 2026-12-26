// ffmpeg으로 영상의 한 부분을 RGBA 장면으로 읽는다. 장면은 넘긴 뒤 바로 버리고 파일로 쓰지 않는다.
import { spawn } from 'node:child_process'
import type { FrameImage } from '@scoreboard/vision'

export interface PixelArea {
  x: number
  y: number
  width: number
  height: number
}

/** at은 그 장면이 화면에 보이던 시각(초)이다. */
export function eachFrame(
  video: string,
  options: { crop: PixelArea; start: number; seconds: number; fps: number },
  onFrame: (image: FrameImage, at: number) => void,
): Promise<void> {
  const { crop, start, seconds, fps } = options
  return new Promise((done, fail) => {
    const filters = `fps=${fps}:start_time=0,crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`
    // -t는 입력 앞에 두어야 끝에서 다음 구간의 장면을 겹쳐 읽지 않는다.
    const child = spawn('ffmpeg', ['-v', 'error', '-ss', String(start), '-t', String(seconds), '-i', video, '-vf', filters, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
    const bytes = crop.width * crop.height * 4
    let rest: Buffer = Buffer.alloc(0)
    let index = 0
    // fps 여과기는 간격의 처음이 아니라 가운데에 보이던 장면을 고른다.
    const timeOf = (frame: number) => start + (frame + 0.5) / fps
    child.stdout.on('data', (chunk: Buffer) => {
      rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk])
      while (rest.length >= bytes) {
        onFrame({ width: crop.width, height: crop.height, data: new Uint8ClampedArray(rest.subarray(0, bytes)) }, timeOf(index))
        rest = rest.subarray(bytes)
        index += 1
      }
    })
    child.stderr.pipe(process.stderr)
    child.on('error', fail)
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`ffmpeg 종료 코드 ${code}`))))
  })
}
