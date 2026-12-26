// 녹화 파일을 브라우저 안에서 판 단위 클립으로 자른다 (설계 docs/planning/09-prediction-design.md 3장).
// 화면 이미지는 메모리에서만 다루고 저장하지 않는다. 클립은 인식 요청에 쓰고 버린다.
import { cardCoverage, findRoundSpans } from '@scoreboard/vision'
import type { CoverageSample, Region, RoundSpan } from '@scoreboard/vision'

/** 흰 화소 비율을 잴 때 쓰는 작은 크기. 한 장당 계산을 가볍게 한다 */
const SCAN_WIDTH = 148
/** 클립 가로 화소. 측정에서 카드 패널을 원본의 두 배로 키웠을 때 세 번째 카드까지 읽혔다 */
const CLIP_WIDTH = 1184
const CLIP_FPS = 30
const CLIP_BITRATE = 4_000_000
const MEDIA_TIMEOUT_MS = 15_000

export interface Recording {
  video: HTMLVideoElement
  duration: number
  release(): void
}

function abortError(): DOMException {
  return new DOMException('녹화 처리를 멈췄습니다.', 'AbortError')
}

function waitFor(target: EventTarget, type: string, signal?: AbortSignal, timeoutMs = MEDIA_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('영상 응답 시간이 초과되었습니다.'))
    }, timeoutMs)
    const done = () => {
      cleanup()
      resolve()
    }
    const failed = () => {
      cleanup()
      reject(new Error('영상을 읽지 못했습니다.'))
    }
    const aborted = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => {
      clearTimeout(timer)
      target.removeEventListener(type, done)
      target.removeEventListener('error', failed)
      signal?.removeEventListener('abort', aborted)
    }
    target.addEventListener(type, done, { once: true })
    target.addEventListener('error', failed, { once: true })
    signal?.addEventListener('abort', aborted, { once: true })
  })
}

async function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw abortError()
  const target = Math.max(0, time)
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - target) < 1e-3) return
  const seeked = waitFor(video, 'seeked', signal)
  video.currentTime = target
  await seeked
}

export async function openRecording(file: Blob, signal?: AbortSignal): Promise<Recording> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  const release = () => {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
  try {
    await waitFor(video, 'loadeddata', signal)
    // 브라우저 MediaRecorder로 만든 WebM은 길이 헤더가 없어 Infinity로 열릴 수 있다. 끝으로 한 번 이동해 실제 길이를 구한다.
    if (video.duration === Infinity) {
      await seek(video, 1e10, signal)
      await seek(video, 0, signal)
    }
  } catch (error) {
    release()
    throw error
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0 || video.videoWidth === 0 || video.videoHeight === 0) {
    release()
    throw new Error('영상 길이를 알 수 없습니다.')
  }
  return { video, duration: video.duration, release }
}

function sourceRect(video: HTMLVideoElement, region: Region) {
  return {
    sx: Math.round(region.x * video.videoWidth),
    sy: Math.round(region.y * video.videoHeight),
    sw: Math.max(1, Math.round(region.width * video.videoWidth)),
    sh: Math.max(1, Math.round(region.height * video.videoHeight)),
  }
}

/** 1초마다 카드 영역의 흰 화소 비율을 잰다. onProgress는 0~1 */
export async function scanRecording(
  recording: Recording,
  region: Region,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<CoverageSample[]> {
  const { video, duration } = recording
  const { sx, sy, sw, sh } = sourceRect(video, region)
  const canvas = document.createElement('canvas')
  canvas.width = SCAN_WIDTH
  canvas.height = Math.max(1, Math.round((SCAN_WIDTH * sh) / sw))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('캔버스를 만들 수 없습니다.')
  const samples: CoverageSample[] = []
  const last = Math.floor(duration)
  for (let time = 0; time <= last; time += 1) {
    if (signal?.aborted) throw abortError()
    await seek(video, Math.max(0, Math.min(time, duration - 0.05)), signal)
    context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    samples.push({ time, coverage: cardCoverage(context.getImageData(0, 0, canvas.width, canvas.height)) })
    onProgress(last === 0 ? 1 : time / last)
  }
  return samples
}

export { findRoundSpans }

function recorderMimeType(): string {
  for (const type of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  throw new Error('이 브라우저는 영상 클립을 만들 수 없습니다.')
}

/** 녹화는 움직이는 화면을 다시 담아야 하므로 구간 길이만큼 실제 시간이 걸린다. */
export async function extractClip(recording: Recording, span: RoundSpan, region: Region, signal?: AbortSignal): Promise<Blob> {
  const { video } = recording
  const { sx, sy, sw, sh } = sourceRect(video, region)
  const canvas = document.createElement('canvas')
  canvas.width = CLIP_WIDTH
  // VP8/VP9는 짝수 크기가 안전하다.
  canvas.height = Math.max(2, Math.round((CLIP_WIDTH * sh) / sw / 2) * 2)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('캔버스를 만들 수 없습니다.')
  const draw = () => context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)

  await seek(video, span.start, signal)
  draw()
  const stream = canvas.captureStream(CLIP_FPS)
  const recorder = new MediaRecorder(stream, { mimeType: recorderMimeType(), videoBitsPerSecond: CLIP_BITRATE })
  const chunks: Blob[] = []
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }

  let running = true
  let timer: ReturnType<typeof setInterval> | undefined
  let stopError: unknown

  const finish = (error?: unknown) => {
    if (!running) return
    running = false
    if (error !== undefined) stopError = error
    if (timer !== undefined) clearInterval(timer)
    video.pause()
    if (recorder.state !== 'inactive') recorder.stop()
  }

  const onEnded = () => {
    draw()
    finish()
  }
  const onError = () => finish(new Error('영상을 읽지 못했습니다.'))
  const onAbort = () => finish(abortError())

  try {
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve()
      recorder.onerror = () => reject(new Error('클립을 만들지 못했습니다.'))
    })

    video.addEventListener('ended', onEnded, { once: true })
    video.addEventListener('error', onError, { once: true })
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) throw abortError()

    const checkDone = () => {
      if (!running) return true
      if (signal?.aborted) {
        finish(abortError())
        return true
      }
      if (video.currentTime >= span.end || video.ended) {
        draw()
        finish()
        return true
      }
      return false
    }

    const pump = () => {
      if (!running) return
      draw()
      if (checkDone()) return
      if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(pump)
      else requestAnimationFrame(pump)
    }

    // 백그라운드 탭이나 마지막 프레임 직후에도 멈추지 않고 끝내도록 주기적으로 확인한다.
    timer = setInterval(checkDone, 100)
    recorder.start()
    video.playbackRate = 1
    await video.play()
    pump()
    await stopped
  } finally {
    running = false
    if (timer !== undefined) clearInterval(timer)
    video.removeEventListener('ended', onEnded)
    video.removeEventListener('error', onError)
    signal?.removeEventListener('abort', onAbort)
    video.pause()
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // 이미 멈춘 상태면 무시한다.
      }
    }
    for (const track of stream.getTracks()) track.stop()
  }

  if (signal?.aborted) throw abortError()
  if (stopError !== undefined) throw stopError
  return new Blob(chunks, { type: 'video/webm' })
}
