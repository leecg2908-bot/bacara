// 화면에서 로드 판을 찾는다. 중국점은 1px만 어긋나도 읽지 못해 손으로 맞추기 어려우므로,
// 판이 없을 때도 보이는 색 동그라미(프로필의 anchors)의 간격으로 위치와 배율을 구한다.
import type { Winner } from '@scoreboard/core'
import { cropPanel, hsvAt, withBrightness } from './panel.ts'
import { brightnessOf, matches } from './readCells.ts'
import { readCounts } from './readCounts.ts'
import type { FrameImage, Region, ScreenProfile } from './types.ts'

interface Disk {
  x: number
  y: number
  diameter: number
}

/** 이보다 작으면 가운데를 정확히 잴 수 없다. */
const MIN_DIAMETER = 8
/** 기준점의 지름에 대한 비율. 이보다 벗어난 동그라미는 기준점이 아니다. */
const MAX_SHIFT = 0.15
const MAX_SIZE_ERROR = 0.2
/** 로드 판이 화면 밖으로 나가도 되는 정도. 재는 오차와 조금 잘린 가장자리만 봐준다. */
export const MAX_OUTSIDE = 0.01
/** 안을 채운 넓이를 타원의 넓이로 나눈 값. 네모는 1.27이고, 0.6배로 작고 색이 번진 동그라미는 1.19까지 나온다. */
const DISK_FILL = { min: 0.85, max: 1.2 }

/** 같은 색으로 이어진 덩어리 중 동그란 것만 고른다. 고리도 바깥 모양이 같아 함께 나온다. */
function findDisks(frame: FrameImage, colors: readonly Winner[], palette: ScreenProfile['palette']): Map<Winner, Disk[]> {
  const { width, height } = frame
  const kinds = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4
      const [red, green, blue] = [frame.data[at] ?? 0, frame.data[at + 1] ?? 0, frame.data[at + 2] ?? 0]
      // 화면 대부분인 회색과 검정은 색을 계산하지 않고 넘긴다.
      if (Math.max(red, green, blue) - Math.min(red, green, blue) < 20) continue
      const color = hsvAt(frame, x, y)
      kinds[y * width + x] = colors.findIndex((name) => matches(color, palette[name])) + 1
    }
  }

  // 가로로 이어진 조각을 위 줄의 조각과 묶는다.
  const parents: number[] = []
  const boxes: Array<{ kind: number; left: number; right: number; top: number; bottom: number }> = []
  const rootOf = (index: number): number => {
    let root = index
    while (parents[root] !== undefined && parents[root] !== root) root = parents[root] ?? root
    parents[index] = root
    return root
  }
  let above: number[] = []
  for (let y = 0; y < height; y += 1) {
    const row: number[] = []
    let next = 0
    for (let x = 0; x < width; ) {
      const kind = kinds[y * width + x] ?? 0
      const left = x
      while (x < width && kinds[y * width + x] === kind) x += 1
      if (kind === 0) continue
      const own = parents.length
      parents.push(own)
      boxes.push({ kind, left, right: x - 1, top: y, bottom: y })
      row.push(own)
      while (next < above.length && (boxes[above[next] ?? 0]?.right ?? 0) < left - 1) next += 1
      for (let other = next; other < above.length; other += 1) {
        const run = above[other] ?? 0
        if ((boxes[run]?.left ?? 0) > x) break
        if (boxes[run]?.kind === kind) parents[rootOf(run)] = rootOf(own)
      }
    }
    above = row
  }

  const shapes = new Map<number, { kind: number; left: number; right: number; top: number; bottom: number }>()
  boxes.forEach((box, index) => {
    const root = rootOf(index)
    const shape = shapes.get(root)
    if (!shape) return void shapes.set(root, { ...box })
    shape.left = Math.min(shape.left, box.left)
    shape.right = Math.max(shape.right, box.right)
    shape.bottom = Math.max(shape.bottom, box.bottom)
  })

  const disks = new Map<Winner, Disk[]>(colors.map((name) => [name, []]))
  for (const { kind, left, right, top, bottom } of shapes.values()) {
    const across = right - left + 1
    const down = bottom - top + 1
    if (Math.min(across, down) < MIN_DIAMETER || Math.max(across, down) > Math.min(across, down) * 1.25) continue
    // 안의 글자에 치우치지 않게 줄마다 양 끝 사이를 채워서 잰다.
    let area = 0
    let sumX = 0
    let sumY = 0
    for (let y = top; y <= bottom; y += 1) {
      let first = left
      let last = right
      while (first <= right && kinds[y * width + first] !== kind) first += 1
      while (last > first && kinds[y * width + last] !== kind) last -= 1
      const length = Math.max(0, last - first + 1)
      area += length
      sumX += (length * (first + last + 1)) / 2
      sumY += length * (y + 0.5)
    }
    const fill = area / ((Math.PI / 4) * across * down)
    const name = colors[kind - 1]
    if (name && fill > DISK_FILL.min && fill < DISK_FILL.max) disks.get(name)?.push({ x: sumX / area, y: sumY / area, diameter: 2 * Math.sqrt(area / Math.PI) })
  }
  return disks
}

/** 옆에 보이는 구슬판의 구슬도 기준점처럼 늘어설 수 있다. 로드 판이면 그 자리에서 집계가 읽힌다. */
function readsCounts(frame: FrameImage, region: Region, profile: ScreenProfile): boolean {
  const panel = cropPanel(frame, region, profile.panelSize)
  return readCounts(withBrightness(panel, brightnessOf(panel, profile)), profile) !== null
}

/** 찾지 못하면 null. near를 주면 여러 개 중 그 자리에 가장 가까운 것을, 없으면 가장 큰 것을 고른다. */
export function locatePanel(frame: FrameImage, profile: ScreenProfile, near?: Region): Region | null {
  const { panelSize } = profile
  const anchors = profile.anchors.map((anchor) => ({
    color: anchor.color,
    x: anchor.x * panelSize.width,
    y: anchor.y * panelSize.height,
    diameter: anchor.diameter * panelSize.width,
  }))
  const first = anchors[0]
  const last = anchors.at(-1)
  if (!first || !last || first === last) return null
  const disks = findDisks(frame, [...new Set(anchors.map((anchor) => anchor.color))], profile.palette)
  const disksOf = (color: Winner) => disks.get(color) ?? []

  const found: Region[] = []
  for (const start of disksOf(first.color)) {
    for (const end of disksOf(last.color)) {
      const guess = (end.x - start.x) / (last.x - first.x)
      const isAt = (anchor: Disk, disk: Disk) => {
        const size = anchor.diameter * guess
        const shift = Math.hypot(disk.x - start.x - (anchor.x - first.x) * guess, disk.y - start.y - (anchor.y - first.y) * guess)
        return shift <= size * MAX_SHIFT && Math.abs(disk.diameter - size) <= size * MAX_SIZE_ERROR
      }
      // 구슬이 많은 화면에서는 짝이 수만 개라, 두 끝이 맞을 때만 나머지를 찾는다.
      if (guess <= 0 || !isAt(first, start) || !isAt(last, end)) continue
      const fits = anchors.flatMap((anchor) => {
        const disk = disksOf(anchor.color).find((one) => isAt(anchor, one))
        return disk ? [{ anchor, disk }] : []
      })
      if (fits.length < anchors.length) continue
      // 배율은 가로와 세로가 같다. 모든 기준점에 가장 잘 맞는 값을 쓴다.
      const mean = (pick: (fit: (typeof fits)[number]) => number) => fits.reduce((sum, fit) => sum + pick(fit), 0) / fits.length
      const middle = { x: mean((fit) => fit.anchor.x), y: mean((fit) => fit.anchor.y) }
      const seen = { x: mean((fit) => fit.disk.x), y: mean((fit) => fit.disk.y) }
      const scale =
        mean((fit) => (fit.anchor.x - middle.x) * (fit.disk.x - seen.x) + (fit.anchor.y - middle.y) * (fit.disk.y - seen.y)) /
        mean((fit) => (fit.anchor.x - middle.x) ** 2 + (fit.anchor.y - middle.y) ** 2)
      const left = (seen.x - middle.x * scale) / frame.width
      const top = (seen.y - middle.y * scale) / frame.height
      const right = left + (panelSize.width * scale) / frame.width
      const bottom = top + (panelSize.height * scale) / frame.height
      if (Math.min(left, top) < -MAX_OUTSIDE || Math.max(right, bottom) > 1 + MAX_OUTSIDE) continue
      // 조금 나간 만큼 자르면 배율이 달라져 오른쪽 열을 읽지 못한다.
      found.push({ x: left, y: top, width: right - left, height: bottom - top })
    }
  }
  const away = (region: Region) =>
    near ? Math.hypot(region.x + region.width / 2 - near.x - near.width / 2, region.y + region.height / 2 - near.y - near.height / 2) : -region.width
  found.sort((a, b) => away(a) - away(b))
  // 하나뿐이면 집계가 잠깐 가려졌어도 그 자리를 쓴다.
  return (found.length > 1 ? found.find((region) => readsCounts(frame, region, profile)) : undefined) ?? found[0] ?? null
}
