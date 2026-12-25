// 안드로이드 앱이 건네는 장면. 주소는 앱 안에서만 열리고 인터넷으로 나가지 않는다.
import type { FrameImage, Region } from '@scoreboard/vision'
import type { PixelBox } from './frameReader.ts'

const FRAME_PATH = '/_screen/frame'

/** 화면 한 장, 또는 그중에서 달라고 한 부분 */
export interface NativePicture {
  width: number
  height: number
  /** pixels에 담긴 자리 */
  area: PixelBox
  /** RGBA 순서. 우리 앱이 화면을 다 가린 장면에는 없다. */
  pixels: Uint8ClampedArray<ArrayBuffer> | null
  /** 우리 앱이나 떠 있는 창이 가린 자리 */
  cover: PixelBox | null
  close(): void
}

const boxFrom = (text: string): PixelBox => {
  const [x = 0, y = 0, width = 0, height = 0] = text.split(',').map(Number)
  return { x, y, width, height }
}

/** 새 장면이 없으면 null. 캡처가 끝났으면(410) 'gone' — 앱의 끝남 알림이 누락돼도 부르는 쪽이 멈출 수 있다. */
export async function takeNative(wanted: Region | null): Promise<NativePicture | 'gone' | null> {
  const response = await fetch(wanted ? `${FRAME_PATH}?area=${[wanted.x, wanted.y, wanted.width, wanted.height].join()}` : FRAME_PATH)
  if (response.status === 410) return 'gone'
  if (response.status !== 200) return null
  const { width, height } = boxFrom(`0,0,${response.headers.get('x-size')}`)
  const cover = response.headers.get('x-cover')
  const bytes = await response.arrayBuffer()
  return {
    width,
    height,
    area: boxFrom(response.headers.get('x-area') ?? ''),
    pixels: bytes.byteLength > 0 ? new Uint8ClampedArray(bytes) : null,
    cover: cover ? boxFrom(cover) : null,
    close: () => {},
  }
}

/** 받은 화소에서 화면의 box 부분을 가로 width 화소로 꺼낸다. */
export function cutNative({ area, pixels }: NativePicture, box: PixelBox, width: number): FrameImage {
  const scale = box.width / width
  const height = Math.max(1, Math.round(box.height / scale))
  const data = new Uint8ClampedArray(width * height * 4)
  if (!pixels || area.width <= 0 || area.height <= 0) return { width, height, data }
  const clampX = (x: number) => Math.min(area.width - 1, Math.max(0, box.x - area.x + Math.floor(x * scale)))
  const clampY = (y: number) => Math.min(area.height - 1, Math.max(0, box.y - area.y + Math.floor(y * scale)))
  const at = (x: number, y: number) => (clampY(y) * area.width + clampX(x)) * 4
  const inBounds = box.x >= area.x && box.y >= area.y && box.x + width <= area.x + area.width && box.y + height <= area.y + area.height
  for (let y = 0; y < height; y += 1) {
    if (scale === 1 && inBounds) {
      const start = ((box.y - area.y + y) * area.width + (box.x - area.x)) * 4
      data.set(pixels.subarray(start, start + width * 4), y * width * 4)
      continue
    }
    for (let x = 0; x < width; x += 1) {
      const from = at(x, y)
      data.set(pixels.subarray(from, from + 4), (y * width + x) * 4)
    }
  }
  return { width, height, data }
}
