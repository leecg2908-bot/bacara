// 화면 공유 한 번의 수명. 트랙, Worker, 감시자를 여기서 만들고 stop()에서 모두 정리한다.
import type { FromWorker, ToWorker } from './probeProtocol.ts'
import type { Snapshot } from './probeStats.ts'

declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<VideoFrame>
}

export interface CaptureEvents {
  onSnapshot(snapshot: Snapshot): void
  onMuted(muted: boolean): void
  /** 사용자가 버튼을 누르지 않았는데 끝난 경우 */
  onEnded(reason: string): void
}

export interface CaptureSession {
  method: string
  surface: string
  /** false면 같은 화면을 다시 읽을 수 있어 화면 변화 여부를 알 수 없다. */
  detectsNewFrames: boolean
  stop(): void
}

const SURFACES: Record<string, string> = { browser: '탭', window: '창', monitor: '전체 화면' }

export async function startCapture(events: CaptureEvents, signal: AbortSignal): Promise<CaptureSession> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  const stopTracks = () => stream.getTracks().forEach((track) => track.stop())
  const [track] = stream.getVideoTracks()
  // 선택 창이 열린 사이에 화면을 벗어났으면 바로 끈다.
  if (!track || signal.aborted) {
    stopTracks()
    throw new DOMException('공유를 시작하지 않았습니다.', 'AbortError')
  }

  let worker: Worker | null = null
  let video: HTMLVideoElement | null = null
  let grabbing = false
  let stopped = false

  const send = (message: ToWorker, transfer: Transferable[] = []) => worker?.postMessage(message, transfer)
  const onVisibility = () => send({ type: 'visibility', hidden: document.hidden })

  const stop = () => {
    if (stopped) return
    stopped = true
    document.removeEventListener('visibilitychange', onVisibility)
    stopTracks()
    if (video) video.srcObject = null
    worker?.terminate()
    worker = null
  }
  const end = (reason: string) => {
    if (stopped) return
    stop()
    events.onEnded(reason)
  }

  // 대체 방식: 화면에 붙이지 않은 video에서 한 장씩 꺼내 넘긴다. 앞 장을 꺼내는 중이면 건너뛴다.
  const grab = async () => {
    if (!video || grabbing || video.videoWidth === 0) return
    grabbing = true
    try {
      const bitmap = await createImageBitmap(video)
      if (stopped) bitmap.close()
      else send({ type: 'bitmap', bitmap }, [bitmap])
    } finally {
      grabbing = false
    }
  }

  try {
    worker = new Worker(new URL('./probe.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (stopped) return
      if (data.type === 'snapshot') events.onSnapshot(data.snapshot)
      else if (data.type === 'grab') grab().catch((error: unknown) => end(`프레임 읽기 실패: ${String(error)}`))
      else if (data.type === 'ended') end('공유가 끝났습니다.')
      else end(`Worker 오류: ${data.message}`)
    }
    worker.onerror = (event) => end(`Worker 오류: ${event.message}`)
    track.addEventListener('ended', () => end('브라우저에서 공유를 중지했습니다.'))
    track.addEventListener('mute', () => events.onMuted(true))
    track.addEventListener('unmute', () => events.onMuted(false))
    document.addEventListener('visibilitychange', onVisibility)

    let method: string
    const detectsNewFrames = 'MediaStreamTrackProcessor' in window
    if (detectsNewFrames) {
      method = 'MediaStreamTrackProcessor (스트림을 Worker로 넘김)'
      const { readable } = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 })
      send({ type: 'start-stream', readable, hidden: document.hidden }, [readable])
    } else {
      method = '대체 방식 (video에서 꺼내 Worker로 넘김, 화면 변화 여부는 알 수 없음)'
      video = document.createElement('video')
      video.muted = true
      video.srcObject = stream
      await video.play()
      send({ type: 'start-bitmap', hidden: document.hidden })
    }

    const surface = SURFACES[track.getSettings().displaySurface ?? ''] ?? '알 수 없음'
    return { method, surface, detectsNewFrames, stop }
  } catch (error) {
    stop()
    throw error
  }
}
