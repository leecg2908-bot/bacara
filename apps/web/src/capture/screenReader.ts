// 브라우저 화면 공유 한 번의 수명. 트랙과 Worker를 여기서 만들고 stop()에서 모두 정리한다.
import type { FrameEndReason, Region } from '@scoreboard/vision'
import type { FromWorker, ReadTarget, ScreenReading, ToWorker } from './protocol.ts'

export type { ReadTarget } from './protocol.ts'

export interface ScreenEvents {
  onReading(reading: ScreenReading): void
  /** 앱이 멈추지 않았는데 끝난 경우. 트랙과 Worker는 이미 놓았다. */
  onEnd(reason: FrameEndReason): void
}

export interface ScreenReader {
  preview: MediaStream
  read(target: ReadTarget): void
  /** 화면에서 로드 판을 찾는다. 찾지 못했거나 멈췄으면 null */
  locate(profileId: string, near?: Region): Promise<Region | null>
  stop(): void
}

/** 화면 선택 창을 연다. 취소하거나 막혔으면 브라우저의 오류를 그대로 던진다. */
export type OpenScreen = (events: ScreenEvents) => Promise<ScreenReader>

// TypeScript의 DOM 타입에 아직 없는 것만 적는다.
declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<VideoFrame>
}
declare class CaptureController {
  setFocusBehavior(behavior: 'no-focus-change'): void
}

export const openBrowserScreen: OpenScreen = async (events) => {
  const controller = typeof CaptureController === 'undefined' ? undefined : new CaptureController()
  // 고른 창으로 넘어가지 않고 이 화면에 남아 영역을 맞추게 한다.
  controller?.setFocusBehavior('no-focus-change')
  const wanted = { video: true, audio: false, selfBrowserSurface: 'exclude', controller }
  const stream = await navigator.mediaDevices.getDisplayMedia(wanted)

  let worker: Worker | null = null
  let video: HTMLVideoElement | null = null
  let isGrabbing = false
  let stopped = false
  let searchCount = 0
  const searches = new Map<number, (region: Region | null) => void>()
  const send = (message: ToWorker, transfer: Transferable[] = []) => worker?.postMessage(message, transfer)

  function stop() {
    if (stopped) return
    stopped = true
    for (const one of stream.getTracks()) one.stop()
    if (video) video.srcObject = null
    worker?.terminate()
    for (const resolve of searches.values()) resolve(null)
    searches.clear()
  }
  function end(reason: FrameEndReason) {
    if (stopped) return
    stop()
    events.onEnd(reason)
  }

  try {
    const [track] = stream.getVideoTracks()
    if (!track) throw new Error('받은 화면에 영상이 없습니다.')

    const grab = async () => {
      if (!video || isGrabbing || video.videoWidth === 0 || track.muted) return
      isGrabbing = true
      try {
        const bitmap = await createImageBitmap(video)
        if (stopped) bitmap.close()
        else send({ type: 'bitmap', bitmap }, [bitmap])
      } finally {
        isGrabbing = false
      }
    }

    worker = new Worker(new URL('./screen.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (stopped) return
      switch (data.type) {
        case 'reading':
          return events.onReading(data.reading)
        case 'located':
          searches.get(data.id)?.(data.region)
          return void searches.delete(data.id)
        case 'grab':
          return void grab().catch(() => end('error'))
        case 'ended':
          return end('user')
        case 'error':
          return end('error')
      }
    }
    worker.onerror = () => end('error')
    track.addEventListener('ended', () => end('user'))
    track.addEventListener('mute', () => send({ type: 'muted', muted: true }))
    track.addEventListener('unmute', () => send({ type: 'muted', muted: false }))

    if (typeof MediaStreamTrackProcessor === 'undefined') {
      // 대체 방식: 화면에 붙이지 않은 video에서 Worker가 달라고 할 때마다 한 장씩 꺼낸다.
      video = document.createElement('video')
      video.muted = true
      video.srcObject = stream
      await video.play()
      send({ type: 'pictures' })
    } else {
      const { readable } = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 })
      send({ type: 'stream', readable }, [readable])
    }
    if (stopped) throw new Error('준비하는 사이에 공유가 끝났습니다.')
  } catch (error) {
    stop()
    throw error
  }

  return {
    preview: stream,
    read: (target) => send({ type: 'read', target }),
    locate(profileId, near) {
      if (stopped) return Promise.resolve(null)
      const id = ++searchCount
      return new Promise((resolve) => {
        searches.set(id, resolve)
        send({ type: 'locate', id, profileId, near })
      })
    },
    stop,
  }
}
