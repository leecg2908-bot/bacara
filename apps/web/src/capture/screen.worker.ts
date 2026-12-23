// 화면을 읽는 Worker. 장면은 이 안에서만 다루고 읽은 값만 내보낸다.
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { createFrameReader } from './frameReader.ts'
import type { FromWorker, ToWorker } from './protocol.ts'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  postMessage(message: FromWorker): void
}

const READ_EVERY_MS = 500
const canvas = new OffscreenCanvas(1, 1)
const context = canvas.getContext('2d', { willReadFrequently: true })

const frames = createFrameReader<VideoFrame | ImageBitmap>({
  profiles: SCREEN_PROFILES,
  sizeOf: (picture) => ('displayWidth' in picture ? { width: picture.displayWidth, height: picture.displayHeight } : { width: picture.width, height: picture.height }),
  pixelsOf(picture, box, width) {
    if (!context) throw new Error('캔버스를 만들 수 없습니다.')
    const height = Math.max(1, Math.round((box.height * width) / box.width))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    // 투명한 부분에 앞 장면이 남지 않게 한다.
    context.globalCompositeOperation = 'copy'
    context.drawImage(picture, box.x, box.y, box.width, box.height, 0, 0, width, height)
    return context.getImageData(0, 0, width, height)
  },
  post: (message) => scope.postMessage(message),
  defer: (callback) => void setTimeout(() => attempt(callback), 0),
  now: () => performance.now(),
})

/** 오류 내용에는 화면에서 온 값이 섞일 수 있어 실패했다는 것만 알린다. */
function attempt(work: () => void) {
  try {
    work()
  } catch {
    scope.postMessage({ type: 'error' })
  }
}

// 읽는 동안에는 다음 장면을 꺼내지 않는다. 그동안 온 장면은 최신 한 장만 남고 버려진다(maxBufferSize: 1).
async function follow(readable: ReadableStream<VideoFrame>) {
  const reader = readable.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    frames.take(value)
  }
  scope.postMessage({ type: 'ended' })
}

function start(grabs: boolean) {
  setInterval(() => {
    attempt(() => frames.tick())
    if (grabs) scope.postMessage({ type: 'grab' })
  }, READ_EVERY_MS)
  if (grabs) scope.postMessage({ type: 'grab' })
}

scope.onmessage = ({ data }) =>
  attempt(() => {
    switch (data.type) {
      case 'stream':
        start(false)
        follow(data.readable).catch(() => scope.postMessage({ type: 'error' }))
        break
      case 'pictures':
        start(true)
        break
      case 'bitmap':
        frames.take(data.bitmap)
        break
      case 'read':
        frames.aim(data.target)
        break
      case 'locate':
        frames.locate(data.id, data.profileId, data.near)
        break
      case 'muted':
        frames.mute(data.muted)
        break
    }
  })
