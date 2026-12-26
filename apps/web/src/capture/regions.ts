// 화면에서 로드 판의 자리를 비교하고 정한다. 값은 모두 화면 크기에 대한 비율이다.
import type { Region, ScreenProfile } from '@scoreboard/vision'

export interface Size {
  width: number
  height: number
}

/** 다시 찾은 위치가 판 너비의 이 비율보다 적게 다르면 재는 오차로 본다. */
const MOVED = 0.001
/** 로드 판이 기준 크기의 이만큼보다 작게 보이면 위치가 맞아도 숫자와 작은 표시를 읽지 못한다. */
const LEAST_SCALE = 0.6

export const sameSize = (a: Size | null | undefined, b: Size) => a?.width === b.width && a.height === b.height

const edgesOf = ({ x, y, width, height }: Region) => [x, y, x + width, y + height]

export function sameRegion(a: Region, b: Region): boolean {
  const edges = edgesOf(b)
  return edgesOf(a).every((edge, index) => Math.abs(edge - (edges[index] ?? 0)) <= a.width * MOVED)
}

/** 두 자리를 합친 넓이 가운데 겹친 부분의 비율. 0~1 */
export function overlapOf(a: Region, b: Region): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  const both = Math.max(0, across) * Math.max(0, down)
  return both / (a.width * a.height + b.width * b.height - both)
}

export const isTooSmall = (region: Region, size: Size, { panelSize }: Pick<ScreenProfile, 'panelSize'>) => region.width * size.width < panelSize.width * LEAST_SCALE

/** 찾지 못했을 때 사용자가 끌어 맞추기 시작할 자리. 로드 판과 비율이 같다. */
export function middleOf(size: Size, { panelSize }: Pick<ScreenProfile, 'panelSize'>): Region {
  const shape = (size.width / size.height) * (panelSize.height / panelSize.width)
  const width = Math.min(0.6, 0.6 / shape)
  const height = width * shape
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height }
}
