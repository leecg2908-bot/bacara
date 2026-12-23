// 캡처 시험용 Worker. 프레임을 읽어 밝기만 재고 바로 해제한다.
import type { FromWorker, ToWorker } from './probeProtocol.ts'
import {
  createStats,
  measureBrightness,
  recordArrival,
  recordProcessed,
  recordTick,
  setHidden,
  takeSnapshot,
  takeTurn,
  TARGET_INTERVAL_MS,
  type ProbeStats,
} from './probeStats.ts'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  postMessage(message: FromWorker): void
}

const canvas = new OffscreenCanvas(64, 36)
const context = canvas.getContext('2d', { willReadFrequently: true })

let stats: ProbeStats | null = null
let nextDue = 0

function process(source: VideoFrame | ImageBitmap) {
  if (!stats || !context) throw new Error('Worker에서 캔버스를 만들 수 없습니다.')
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  stats = recordProcessed(stats, performance.now(), measureBrightness(data))
}

function report() {
  if (stats) scope.postMessage({ type: 'snapshot', snapshot: takeSnapshot(stats, performance.now()) })
}

function fail(error: unknown) {
  scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
}

// 처리는 동기라서 처리하는 동안에는 다음 프레임을 읽지 않는다. 그동안 온 프레임은
// MediaStreamTrackProcessor의 maxBufferSize: 1에 따라 최신 한 장만 남고 버려진다.
async function readFrames(readable: ReadableStream<VideoFrame>) {
  const reader = readable.getReader()
  for (;;) {
    const { value: frame, done } = await reader.read()
    if (done) break
    try {
      if (!stats) continue
      const now = performance.now()
      stats = recordArrival(stats, now, frame.displayWidth, frame.displayHeight)
      const turn = takeTurn(now, nextDue)
      nextDue = turn.nextDue
      if (turn.take) process(frame)
    } finally {
      frame.close()
    }
  }
  report()
  scope.postMessage({ type: 'ended' })
}

function start(hidden: boolean, grab: boolean) {
  const now = performance.now()
  stats = createStats(now, hidden)
  nextDue = now
  setInterval(() => {
    if (!stats) return
    stats = recordTick(stats, performance.now())
    report()
    if (grab) scope.postMessage({ type: 'grab' })
  }, TARGET_INTERVAL_MS)
}

scope.onmessage = ({ data }) => {
  switch (data.type) {
    case 'start-stream':
      start(data.hidden, false)
      readFrames(data.readable).catch(fail)
      break
    case 'start-bitmap':
      start(data.hidden, true)
      break
    case 'bitmap':
      try {
        if (!stats) break
        stats = recordArrival(stats, performance.now(), data.bitmap.width, data.bitmap.height)
        process(data.bitmap)
      } catch (error) {
        fail(error)
      } finally {
        data.bitmap.close()
      }
      break
    case 'visibility':
      if (stats) stats = setHidden(stats, data.hidden, performance.now())
      break
  }
}
