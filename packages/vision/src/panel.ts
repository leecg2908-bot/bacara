// 프레임에서 로드 판만 잘라 프로필의 기준 크기로 맞춘다. 그 뒤의 판독은 모두 기준 크기의 화소로 한다.
import type { FrameImage, Region, ScreenProfile } from './types.ts'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export function cropPanel(frame: FrameImage, region: Region, size: ScreenProfile['panelSize']): FrameImage {
  const { width, height } = size
  const data = new Uint8ClampedArray(width * height * 4)
  const left = region.x * frame.width
  const top = region.y * frame.height
  const stepX = (region.width * frame.width) / width
  const stepY = (region.height * frame.height) / height
  // 줄일 때는 한 화소에 들어오는 원본을 고르게 여러 번 찍어 평균 낸다.
  const samplesX = Math.max(1, Math.ceil(stepX - 0.01))
  const samplesY = Math.max(1, Math.ceil(stepY - 0.01))
  const samples = samplesX * samplesY
  const last = { x: frame.width - 1, y: frame.height - 1 }
  const source = frame.data

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 0
      let green = 0
      let blue = 0
      for (let sub = 0; sub < samples; sub += 1) {
        const sourceX = Math.min(last.x, Math.max(0, left + (x + ((sub % samplesX) + 0.5) / samplesX) * stepX - 0.5))
        const sourceY = Math.min(last.y, Math.max(0, top + (y + (Math.floor(sub / samplesX) + 0.5) / samplesY) * stepY - 0.5))
        const x0 = Math.floor(sourceX)
        const y0 = Math.floor(sourceY)
        const x1 = Math.min(last.x, x0 + 1)
        const y1 = Math.min(last.y, y0 + 1)
        const fx = sourceX - x0
        const fy = sourceY - y0
        const upperLeft = (y0 * frame.width + x0) * 4
        const upperRight = (y0 * frame.width + x1) * 4
        const lowerLeft = (y1 * frame.width + x0) * 4
        const lowerRight = (y1 * frame.width + x1) * 4
        const a = (1 - fx) * (1 - fy)
        const b = fx * (1 - fy)
        const c = (1 - fx) * fy
        const d = fx * fy
        red += (source[upperLeft] ?? 0) * a + (source[upperRight] ?? 0) * b + (source[lowerLeft] ?? 0) * c + (source[lowerRight] ?? 0) * d
        green += (source[upperLeft + 1] ?? 0) * a + (source[upperRight + 1] ?? 0) * b + (source[lowerLeft + 1] ?? 0) * c + (source[lowerRight + 1] ?? 0) * d
        blue += (source[upperLeft + 2] ?? 0) * a + (source[upperRight + 2] ?? 0) * b + (source[lowerLeft + 2] ?? 0) * c + (source[lowerRight + 2] ?? 0) * d
      }
      const target = (y * width + x) * 4
      data[target] = red / samples
      data[target + 1] = green / samples
      data[target + 2] = blue / samples
      data[target + 3] = 255
    }
  }
  return { width, height, data }
}

/** 가장 밝은 흰색이 peak(0~1)인 화면을 원래 밝기로 되돌린다. 많이 어두우면 색을 믿을 수 없으므로 그대로 둔다. */
export function withBrightness(panel: FrameImage, peak: number): FrameImage {
  if (peak >= 0.98 || peak < 0.5) return panel
  return { ...panel, data: panel.data.map((level, index) => (index % 4 === 3 ? level : level / peak)) }
}

/** 로드 판에 대한 비율을 기준 크기의 화소로 바꾼다. */
export const toBox = (region: Region, size: ScreenProfile['panelSize']): Box => ({
  x: region.x * size.width,
  y: region.y * size.height,
  width: region.width * size.width,
  height: region.height * size.height,
})

export interface Hsv {
  h: number
  s: number
  v: number
}

export function hsvAt(panel: FrameImage, x: number, y: number): Hsv {
  const at = (y * panel.width + x) * 4
  const red = (panel.data[at] ?? 0) / 255
  const green = (panel.data[at + 1] ?? 0) / 255
  const blue = (panel.data[at + 2] ?? 0) / 255
  const high = Math.max(red, green, blue)
  const spread = high - Math.min(red, green, blue)
  if (spread === 0) return { h: 0, s: 0, v: high }
  const sector = high === red ? ((green - blue) / spread + 6) % 6 : high === green ? (blue - red) / spread + 2 : (red - green) / spread + 4
  return { h: sector * 60, s: spread / high, v: high }
}

/** 상자 안의 화소를 하나씩 넘긴다. 판을 벗어난 부분은 건너뛴다. */
export function eachPixel(panel: FrameImage, box: Box, visit: (color: Hsv, x: number, y: number) => void): void {
  const right = Math.min(panel.width - 1, Math.round(box.x + box.width))
  const bottom = Math.min(panel.height - 1, Math.round(box.y + box.height))
  for (let y = Math.max(0, Math.round(box.y)); y <= bottom; y += 1) {
    for (let x = Math.max(0, Math.round(box.x)); x <= right; x += 1) visit(hsvAt(panel, x, y), x, y)
  }
}
