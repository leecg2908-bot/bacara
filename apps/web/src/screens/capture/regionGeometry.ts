// 영역 맞추기와 결과 확인의 좌표 계산. 위치는 공유 화면에 대한 비율이고, 옮기는 거리만 공유 화면의 화소다.
import type { Region } from '@scoreboard/vision'

export interface Size {
  width: number
  height: number
}
export interface Point {
  x: number
  y: number
}

export const CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const
export type Handle = (typeof CORNERS)[number] | 'move'

export const ROWS = 6
export const WHOLE: Region = { x: 0, y: 0, width: 1, height: 1 }
/** 이보다 작으면 칸을 알아볼 수 없다. */
const LEAST: Size = { width: 80, height: 24 }
/** 크게 볼 때 둘레에 남기는 여백. 영역 너비에 대한 비율이며 손잡이가 놓일 자리다. */
const MARGIN = 0.08

/** 한 방향에서 한쪽 끝만 옮긴다. side가 없으면 길이를 그대로 두고 통째로 옮긴다. */
function shift(start: number, length: number, by: number, least: number, side?: 'start' | 'end') {
  const end = start + length
  // 자동으로 찾은 자리는 화면 끝을 조금 넘을 수 있다. 그 자리보다 더 나가지만 않게 한다.
  const [first, last] = [Math.min(0, start), Math.max(1, end)]
  if (side === 'start') {
    const moved = Math.max(first, Math.min(end - least, start + by))
    return { start: moved, length: end - moved }
  }
  if (side === 'end') return { start, length: Math.min(last, Math.max(start + least, end + by)) - start }
  return { start: Math.max(first, Math.min(last - length, start + by)), length }
}

const isLeft = (handle: Handle) => handle === 'topLeft' || handle === 'bottomLeft'
const isTop = (handle: Handle) => handle === 'topLeft' || handle === 'topRight'

export function moveHandle(region: Region, handle: Handle, by: Point, source: Size): Region {
  const corner = handle !== 'move'
  const across = shift(region.x, region.width, by.x / source.width, LEAST.width / source.width, corner ? (isLeft(handle) ? 'start' : 'end') : undefined)
  const down = shift(region.y, region.height, by.y / source.height, LEAST.height / source.height, corner ? (isTop(handle) ? 'start' : 'end') : undefined)
  return { x: across.start, y: down.start, width: across.length, height: down.length }
}

/** 화면 낭독기에 알려 줄 위치. 전체 옮기기는 왼쪽 위 모서리로 나타낸다. */
export function handlePoint({ x, y, width, height }: Region, handle: Handle, source: Size): Point {
  const right = handle === 'topRight' || handle === 'bottomRight'
  const bottom = handle === 'bottomLeft' || handle === 'bottomRight'
  const pixel = (share: number, size: number) => Math.round(Math.max(0, Math.min(1, share)) * size)
  return { x: pixel(right ? x + width : x, source.width), y: pixel(bottom ? y + height : y, source.height) }
}

/** 화면 끝을 넘어도 그대로 둔다. 로드 판은 화면 끝에 붙어 있을 때가 많아 넘는 부분에 손잡이가 놓인다. */
export function viewAround(region: Region, source: Size): Region {
  const across = region.width * MARGIN
  const down = (across * source.width) / source.height
  return { x: region.x - across, y: region.y - down, width: region.width + 2 * across, height: region.height + 2 * down }
}

export function contains(view: Region, region: Region): boolean {
  // 비율을 더할 때 생기는 소수 오차는 넘어간다.
  const error = 1e-9
  return (
    region.x >= view.x - error &&
    region.y >= view.y - error &&
    region.x + region.width <= view.x + view.width + error &&
    region.y + region.height <= view.y + view.height + error
  )
}

/** 보이는 범위에 대한 백분율 */
export function edgesIn(view: Region, region: Region) {
  const left = ((region.x - view.x) / view.width) * 100
  const top = ((region.y - view.y) / view.height) * 100
  return { left, top, right: left + (region.width / view.width) * 100, bottom: top + (region.height / view.height) * 100 }
}

export const partOf = (region: Region, part: Region): Region => ({
  x: region.x + part.x * region.width,
  y: region.y + part.y * region.height,
  width: part.width * region.width,
  height: part.height * region.height,
})

/** 칸의 경계를 잇는 SVG 경로. area는 panel에 대한 비율이다. */
export function gridPath(area: Region, { columns, rows }: { columns: number; rows: number }, panel: Size): string {
  const [x, y, width, height] = [area.x * panel.width, area.y * panel.height, area.width * panel.width, area.height * panel.height]
  const down = Array.from({ length: columns + 1 }, (_, col) => `M${x + (width * col) / columns} ${y}v${height}`)
  const across = Array.from({ length: rows + 1 }, (_, row) => `M${x} ${y + (height * row) / rows}h${width}`)
  return [...down, ...across].join('')
}
