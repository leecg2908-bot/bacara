// 화면을 읽는 Worker. 장면은 이 안에서만 다루고 읽은 값만 내보낸다.
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { createFrameReader } from './frameReader.ts'
import { cutNative, takeNative, type NativePicture } from './nativePicture.ts'
import type { FromWorker, ToWorker } from './protocol.ts'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  postMessage(message: FromWorker): void
}

const READ_EVERY_MS = 500
/** 앱은 장면을 먼저 끊고 그다음에 끝난 이유를 알린다. 알림이 닿으면 이 Worker는 바로 없어진다. */
const END_NOTICE_MS = 2000
const canvas = new OffscreenCanvas(1, 1)
const context = canvas.getContext('2d', { willReadFrequently: true })

const frames = createFrameReader<VideoFrame | ImageBitmap | NativePicture>({
  profiles: SCREEN_PROFILES,
  sizeOf: (picture) => ('displayWidth' in picture ? { width: picture.displayWidth, height: picture.displayHeight } : { width: picture.width, height: picture.height }),
  areaOf: (picture) => ('area' in picture ? picture.area : null),
  coverOf: (picture) => ('cover' in picture ? picture.cover : null),
  mayRepeat: (picture) => picture instanceof ImageBitmap,
  pixelsOf(picture, box, width) {
    if ('pixels' in picture) return cutNative(picture, box, width)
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

const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 안드로이드 앱에 장면을 하나씩 달라고 한다. 앞 장면을 다 읽은 뒤에 달라고 하므로 쌓이지 않는다. */
async function followApp(preview: OffscreenCanvas) {
  const brush = preview.getContext('2d')
  for (;;) {
    const startedAt = performance.now()
    const picture = await takeNative(frames.wanted())
    if (picture === 'gone') {
      // 캡처가 끝났다(410). 앱의 끝남 알림이 누락돼도 여기서 폴링을 멈추고 끝났다고 알린다.
      await rest(END_NOTICE_MS)
      scope.postMessage({ type: 'ended' })
      return
    }
    if (picture) frames.take(picture)
    frames.tick()
    const shown = frames.shown()
    if (brush && shown && 'pixels' in shown && shown.pixels) {
      if (preview.width !== shown.width) preview.width = shown.width
      if (preview.height !== shown.height) preview.height = shown.height
      // 미리보기가 나중에 붙을 수 있어 새 장면이 없어도 다시 그린다.
      brush.putImageData(new ImageData(shown.pixels, shown.width, shown.height), 0, 0)
    }
    await rest(Math.max(0, READ_EVERY_MS - (performance.now() - startedAt)))
  }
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
      case 'native':
        followApp(data.preview).catch(() => scope.postMessage({ type: 'error' }))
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
