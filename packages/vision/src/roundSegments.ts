// 녹화 영상을 판 단위로 나눈다 (docs/planning/09-prediction-design.md 3장).
// 카드는 흰 직사각형이라, 카드 영역의 흰 화소 비율이 올라갔다 내려가는 구간을 한 판으로 본다.
import type { FrameImage, Region } from './types.ts'

/**
 * Evolution 스피드 바카라 세로 화면(592×1280) 녹화에서 플레이어·뱅커 카드 패널이 있는 영역.
 * 2026-12-26 녹화 한 편(35판)으로 정했다.
 */
export const DEFAULT_CARD_REGION: Region = { x: 0, y: 500 / 1280, width: 1, height: 300 / 1280 }

export interface SegmentOptions {
  /** 흰 화소 비율이 이보다 크면 카드가 보이는 것으로 본다 */
  threshold: number
  /** 카드가 이 초보다 오래 사라지면 다음 판이다 */
  maxGapSeconds: number
  /** 이보다 짧게 보인 구간은 판으로 보지 않는다 */
  minSeconds: number
  /** 카드가 처음 보인 때보다 이만큼 앞에서 클립을 시작한다. 딜링 장면을 담는다 */
  leadSeconds: number
  /** 카드가 마지막으로 보인 때보다 이만큼 뒤에서 클립을 끝낸다 */
  tailSeconds: number
  /** 한 판 클립의 최대 길이(초). 정지 화면이 길어져도 클립 크기가 상한을 넘지 않게 한다 */
  maxSeconds?: number
}

export const DEFAULT_SEGMENT_OPTIONS: Required<SegmentOptions> = {
  threshold: 0.02,
  maxGapSeconds: 3,
  minSeconds: 2,
  leadSeconds: 6,
  tailSeconds: 4,
  maxSeconds: 45,
}

export interface CoverageSample {
  /** 초 */
  time: number
  /** 0~1 */
  coverage: number
}

export interface RoundSpan {
  /** 클립 시작(초) */
  start: number
  /** 클립 끝(초) */
  end: number
}

/** 거의 흰색(밝고 채도가 낮은) 화소의 비율. 카드 앞면이 여기에 든다. */
export function cardCoverage(frame: FrameImage): number {
  const { data } = frame
  const pixels = data.length / 4
  if (pixels === 0) return 0
  let white = 0
  for (let index = 0; index < data.length; index += 4) {
    const r = data[index]!
    const g = data[index + 1]!
    const b = data[index + 2]!
    const low = Math.min(r, g, b)
    if (low > 200 && Math.max(r, g, b) - low < 40) white += 1
  }
  return white / pixels
}

function sampleStep(sorted: readonly CoverageSample[]): number {
  let step = Infinity
  for (let index = 1; index < sorted.length; index += 1) {
    const diff = sorted[index]!.time - sorted[index - 1]!.time
    if (diff > 0 && diff < step) step = diff
  }
  return Number.isFinite(step) ? Math.min(1, step) : 0
}

/** 시간순 표본에서 판 구간을 찾는다. 구간은 [0, duration] 안으로 자르고 서로 겹치지 않는다. */
export function findRoundSpans(samples: readonly CoverageSample[], duration: number, options: SegmentOptions = DEFAULT_SEGMENT_OPTIONS): RoundSpan[] {
  if (!Number.isFinite(duration) || duration <= 0 || samples.length === 0) return []
  const sorted = [...samples].sort((a, b) => a.time - b.time)
  const step = sampleStep(sorted)
  const maxSeconds = options.maxSeconds ?? DEFAULT_SEGMENT_OPTIONS.maxSeconds
  const visible = sorted.filter((sample) => sample.coverage > options.threshold).map((sample) => sample.time)
  const groups: Array<{ first: number; last: number }> = []
  for (const time of visible) {
    const current = groups.at(-1)
    if (current && time - current.last <= options.maxGapSeconds) current.last = time
    else groups.push({ first: time, last: time })
  }
  const valid = groups.filter(({ first, last }) => last - first + step >= options.minSeconds)
  const spans: RoundSpan[] = []
  for (let index = 0; index < valid.length; index += 1) {
    const { first, last } = valid[index]!
    const nextFirst = valid[index + 1]?.first
    const previousEnd = spans.at(-1)?.end ?? 0
    const start = Math.max(0, previousEnd, first - options.leadSeconds)
    const rawEnd = Math.min(duration, last + options.tailSeconds, nextFirst ?? duration)
    const end = maxSeconds > 0 ? Math.min(rawEnd, start + maxSeconds) : rawEnd
    if (end > start) spans.push({ start, end })
  }
  return spans
}
