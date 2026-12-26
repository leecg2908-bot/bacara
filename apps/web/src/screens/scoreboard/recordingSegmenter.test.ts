// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { DEFAULT_CARD_REGION } from '@scoreboard/vision'
import { extractClip, openRecording, scanRecording } from './recordingSegmenter.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubMedia({
  initialDuration = 10,
  resolvedDuration = 10,
  width = 320,
  height = 640,
  endWithoutFrameCallback = false,
}: {
  initialDuration?: number
  resolvedDuration?: number
  width?: number
  height?: number
  endWithoutFrameCallback?: boolean
} = {}) {
  const stopTrack = vi.fn()
  let currentTime = 0
  let duration = initialDuration
  let ended = false
  const originalCreate = document.createElement.bind(document)

  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-video')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

  class FakeMediaRecorder {
    static isTypeSupported = () => true
    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable: ((event: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    onerror: (() => void) | null = null
    start() {
      this.state = 'recording'
    }
    stop() {
      if (this.state === 'inactive') return
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' }) })
      this.onstop?.()
    }
  }
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)

  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
    if (tagName === 'canvas') {
      const canvas = originalCreate('canvas')
      Object.defineProperty(canvas, 'getContext', {
        value: () => ({
          drawImage: vi.fn(),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            width: w,
            height: h,
            data: new Uint8ClampedArray(w * h * 4).fill(240),
          }),
        }),
      })
      Object.defineProperty(canvas, 'captureStream', {
        value: () => ({ getTracks: () => [{ stop: stopTrack }] }),
      })
      return canvas
    }
    if (tagName === 'video') {
      const video = originalCreate('video')
      Object.defineProperties(video, {
        duration: { get: () => duration },
        videoWidth: { get: () => width },
        videoHeight: { get: () => height },
        readyState: { get: () => 4 },
        seeking: { get: () => false },
        ended: { get: () => ended },
        currentTime: {
          get: () => currentTime,
          set: (next: number) => {
            if (next >= 1e9 && duration === Infinity) {
              duration = resolvedDuration
              currentTime = resolvedDuration
            } else {
              currentTime = next
            }
            queueMicrotask(() => video.dispatchEvent(new Event('seeked')))
          },
        },
        src: {
          get: () => 'blob:test-video',
          set: () => queueMicrotask(() => video.dispatchEvent(new Event('loadeddata'))),
        },
      })
      video.load = vi.fn()
      // 진짜 영상처럼 멈춘 뒤에는 재생 끝(ended)이 오지 않는다. 남은 타이머가 시험이 끝난 뒤에 울리지도 않는다.
      let playing: ReturnType<typeof setTimeout> | undefined
      video.pause = vi.fn(() => clearTimeout(playing))
      video.play = vi.fn(async () => {
        if (endWithoutFrameCallback) {
          // 프레임 콜백이 다시 불리지 않고 바로 재생 끝(ended)이 오는 경우를 흉내 낸다.
          playing = setTimeout(() => {
            currentTime = duration
            ended = true
            video.dispatchEvent(new Event('ended'))
          }, 10)
        } else {
          playing = setTimeout(() => {
            currentTime = duration
          }, 10)
        }
      })
      if (endWithoutFrameCallback) {
        Object.defineProperty(video, 'requestVideoFrameCallback', { value: vi.fn() })
      }
      return video
    }
    return originalCreate(tagName)
  }) as typeof document.createElement)

  return { stopTrack, revoke, getCurrentTime: () => currentTime }
}

describe('recordingSegmenter', () => {
  it('길이가 Infinity인 WebM 녹화도 끝으로 한 번 이동해 실제 길이를 복구한다', async () => {
    const { revoke } = stubMedia({ initialDuration: Infinity, resolvedDuration: 24 })
    const recording = await openRecording(new Blob([new Uint8Array(4)], { type: 'video/webm' }))
    expect(recording.duration).toBe(24)
    recording.release()
    expect(revoke).toHaveBeenCalledWith('blob:test-video')
  })

  it('0.05초보다 짧은 녹화에서도 음수 시각으로 이동하지 않는다', async () => {
    const { getCurrentTime } = stubMedia({ initialDuration: 0.02 })
    const recording = await openRecording(new Blob([new Uint8Array(4)], { type: 'video/mp4' }))
    const samples = await scanRecording(recording, DEFAULT_CARD_REGION, () => {})
    expect(samples).toHaveLength(1)
    expect(getCurrentTime()).toBeGreaterThanOrEqual(0)
    recording.release()
  })

  it('마지막 프레임 이후 requestVideoFrameCallback이 불리지 않아도 ended 이벤트로 클립 추출을 마치고 트랙을 정리한다', async () => {
    const { stopTrack } = stubMedia({ initialDuration: 5, endWithoutFrameCallback: true })
    const recording = await openRecording(new Blob([new Uint8Array(4)], { type: 'video/mp4' }))
    const clip = await extractClip(recording, { start: 0, end: 5 }, DEFAULT_CARD_REGION)
    expect(clip.size).toBeGreaterThan(0)
    expect(stopTrack).toHaveBeenCalledTimes(1)
    recording.release()
  })

  it('클립 추출 도중 중단(abort)하면 즉시 멈추고 스트림 트랙을 해제한다', async () => {
    const { stopTrack } = stubMedia({ initialDuration: 100, endWithoutFrameCallback: true })
    const recording = await openRecording(new Blob([new Uint8Array(4)], { type: 'video/mp4' }))
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 5)
    await expect(extractClip(recording, { start: 0, end: 50 }, DEFAULT_CARD_REGION, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(stopTrack).toHaveBeenCalledTimes(1)
    recording.release()
  })
})
