// 캡처 시험 페이지의 계산 부분. 브라우저 API를 쓰지 않는 순수 함수만 둔다.
// 시각은 모두 밀리초이며 부르는 쪽이 넘긴다.

export const TARGET_INTERVAL_MS = 500
export const RATE_WINDOW_MS = 10_000
/** 이 시간 넘게 새 화면이 오지 않으면 "새 화면 없음"으로 표시한다. */
export const NO_FRAME_AFTER_MS = 2_000
/** 밝기(0~255)가 이 값보다 낮은 점을 어두운 점으로 센다. */
export const DARK_LUMA = 16
/** 어두운 점이 이 비율 이상이면 검은 화면으로 본다. */
export const BLACK_DARK_RATIO = 0.98

export interface FrameBrightness {
  mean: number
  black: boolean
}

/** RGBA 픽셀 배열의 평균 밝기와 검은 화면 여부를 구한다. */
export function measureBrightness(rgba: ArrayLike<number>): FrameBrightness {
  const pixels = Math.floor(rgba.length / 4)
  if (pixels === 0) return { mean: 0, black: true }
  let sum = 0
  let dark = 0
  for (let i = 0; i < pixels * 4; i += 4) {
    const luma = 0.2126 * (rgba[i] ?? 0) + 0.7152 * (rgba[i + 1] ?? 0) + 0.0722 * (rgba[i + 2] ?? 0)
    sum += luma
    if (luma < DARK_LUMA) dark += 1
  }
  return { mean: sum / pixels, black: dark / pixels >= BLACK_DARK_RATIO }
}

/**
 * 초당 2장 목표의 문지기. nextDue 이전의 프레임은 버린다.
 * 도착 간격이 흔들려도 평균이 목표에 맞도록 다음 차례를 일정한 간격으로 잡고,
 * 한 차례 넘게 밀렸으면 몰아서 처리하지 않고 지금부터 다시 센다.
 */
export function takeTurn(now: number, nextDue: number): { take: boolean; nextDue: number } {
  if (now < nextDue) return { take: false, nextDue }
  const late = now - nextDue >= TARGET_INTERVAL_MS
  return { take: true, nextDue: (late ? now : nextDue) + TARGET_INTERVAL_MS }
}

export interface ProbeStats {
  startedAt: number
  arrived: number
  lastArrivalAt: number | null
  processed: number
  recentProcessedAt: readonly number[]
  lastProcessedAt: number | null
  longestFrameGapMs: number
  minRate: number | null
  lastMean: number | null
  meanSum: number
  blackCount: number
  width: number
  height: number
  sizeChanges: number
  hidden: boolean
  hiddenMs: number
  hiddenProcessed: number
  lastTickAt: number
  longestTickGapMs: number
  noFrameMs: number
}

export function createStats(now: number, hidden: boolean): ProbeStats {
  return {
    startedAt: now,
    arrived: 0,
    lastArrivalAt: null,
    processed: 0,
    recentProcessedAt: [],
    lastProcessedAt: null,
    longestFrameGapMs: 0,
    minRate: null,
    lastMean: null,
    meanSum: 0,
    blackCount: 0,
    width: 0,
    height: 0,
    sizeChanges: 0,
    hidden,
    hiddenMs: 0,
    hiddenProcessed: 0,
    lastTickAt: now,
    longestTickGapMs: 0,
    noFrameMs: 0,
  }
}

/** 새 화면이 도착했다. 버리는 프레임도 여기에는 센다. */
export function recordArrival(s: ProbeStats, now: number, width: number, height: number): ProbeStats {
  const resized = s.width > 0 && (s.width !== width || s.height !== height)
  return {
    ...s,
    arrived: s.arrived + 1,
    lastArrivalAt: now,
    width,
    height,
    sizeChanges: s.sizeChanges + (resized ? 1 : 0),
  }
}

export function recordProcessed(s: ProbeStats, now: number, frame: FrameBrightness): ProbeStats {
  const gap = s.lastProcessedAt === null ? 0 : now - s.lastProcessedAt
  return {
    ...s,
    processed: s.processed + 1,
    recentProcessedAt: [...s.recentProcessedAt.filter((t) => t > now - RATE_WINDOW_MS), now],
    lastProcessedAt: now,
    longestFrameGapMs: Math.max(s.longestFrameGapMs, gap),
    lastMean: frame.mean,
    meanSum: s.meanSum + frame.mean,
    blackCount: s.blackCount + (frame.black ? 1 : 0),
    hiddenProcessed: s.hiddenProcessed + (s.hidden ? 1 : 0),
  }
}

/** 최근 10초의 초당 처리 장수. 시작한 지 10초가 안 됐으면 지난 시간으로 나눈다. */
export function recentRate(s: ProbeStats, now: number): number {
  const span = Math.min(RATE_WINDOW_MS, now - s.startedAt)
  if (span <= 0) return 0
  return s.recentProcessedAt.filter((t) => t > now - RATE_WINDOW_MS).length / (span / 1000)
}

/** 일정한 간격의 확인. 새 화면이 없어도 불리므로 "멈춤"과 "화면 변화 없음"을 가를 수 있다. */
export function recordTick(s: ProbeStats, now: number): ProbeStats {
  const step = now - s.lastTickAt
  const quietSince = s.lastArrivalAt ?? s.startedAt
  const full = now - s.startedAt >= RATE_WINDOW_MS
  const rate = recentRate(s, now)
  return {
    ...s,
    lastTickAt: now,
    longestTickGapMs: Math.max(s.longestTickGapMs, step),
    hiddenMs: s.hiddenMs + (s.hidden ? step : 0),
    noFrameMs: s.noFrameMs + (now - quietSince > NO_FRAME_AFTER_MS ? step : 0),
    minRate: full ? Math.min(s.minRate ?? rate, rate) : s.minRate,
  }
}

export function setHidden(s: ProbeStats, hidden: boolean, now: number): ProbeStats {
  if (hidden === s.hidden) return s
  // 상태가 바뀌기 전까지의 시간을 이전 상태로 먼저 정산한다.
  return { ...recordTick(s, now), hidden }
}

export type FrameFlow = 'waiting' | 'receiving' | 'no-new-frame'

export interface Snapshot {
  elapsedMs: number
  flow: FrameFlow
  sinceArrivalMs: number | null
  width: number
  height: number
  sizeChanges: number
  arrived: number
  processed: number
  recentRate: number
  minRate: number | null
  longestFrameGapMs: number
  longestTickGapMs: number
  noFrameMs: number
  lastMean: number | null
  averageMean: number | null
  blackCount: number
  blackRatio: number | null
  hiddenMs: number
  hiddenProcessed: number
}

export function takeSnapshot(s: ProbeStats, now: number): Snapshot {
  const sinceArrivalMs = s.lastArrivalAt === null ? null : now - s.lastArrivalAt
  const ongoingGap = s.lastProcessedAt === null ? 0 : now - s.lastProcessedAt
  return {
    elapsedMs: now - s.startedAt,
    flow:
      sinceArrivalMs === null ? 'waiting' : sinceArrivalMs > NO_FRAME_AFTER_MS ? 'no-new-frame' : 'receiving',
    sinceArrivalMs,
    width: s.width,
    height: s.height,
    sizeChanges: s.sizeChanges,
    arrived: s.arrived,
    processed: s.processed,
    recentRate: recentRate(s, now),
    minRate: s.minRate,
    longestFrameGapMs: Math.max(s.longestFrameGapMs, ongoingGap),
    longestTickGapMs: s.longestTickGapMs,
    noFrameMs: s.noFrameMs,
    lastMean: s.lastMean,
    averageMean: s.processed === 0 ? null : s.meanSum / s.processed,
    blackCount: s.blackCount,
    blackRatio: s.processed === 0 ? null : s.blackCount / s.processed,
    hiddenMs: s.hiddenMs,
    hiddenProcessed: s.hiddenProcessed,
  }
}

export interface MemoryStats {
  start: number
  current: number
  peak: number
}

/** bytes가 null이면 지원하지 않는 브라우저다. */
export function updateMemory(prev: MemoryStats | null, bytes: number | null): MemoryStats | null {
  if (bytes === null) return prev
  if (prev === null) return { start: bytes, current: bytes, peak: bytes }
  return { start: prev.start, current: bytes, peak: Math.max(prev.peak, bytes) }
}

export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}분 ${String(total % 60).padStart(2, '0')}초`
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}초`
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}MB`
const brightness = (value: number | null) => (value === null ? '-' : value.toFixed(1))

export interface SummaryContext {
  method: string
  surface: string
  userAgent: string
  memory: MemoryStats | null
  state: string
}

/** 화면에 보여 주는 값. 표와 복사용 글이 같은 목록을 쓴다. */
export function summaryRows(snapshot: Snapshot, context: SummaryContext): [string, string][] {
  const { memory } = context
  return [
    ['상태', context.state],
    ['읽기 방식', context.method],
    ['공유 대상 종류', context.surface],
    ['경과 시간', formatDuration(snapshot.elapsedMs)],
    [
      '화면 크기',
      snapshot.width > 0 ? `${snapshot.width}×${snapshot.height} (바뀐 횟수 ${snapshot.sizeChanges})` : '-',
    ],
    ['받은 새 화면', `${snapshot.arrived}장`],
    ['처리한 장수', `${snapshot.processed}장`],
    ['최근 10초 초당 장수', snapshot.recentRate.toFixed(2)],
    ['초당 장수 최저값 (화면이 멈춘 구간 포함)', snapshot.minRate === null ? '- (10초 뒤부터)' : snapshot.minRate.toFixed(2)],
    ['가장 긴 프레임 간격', seconds(snapshot.longestFrameGapMs)],
    ['새 화면 없음 누적 (2초 넘긴 부분)', seconds(snapshot.noFrameMs)],
    ['Worker 타이머 가장 긴 간격', seconds(snapshot.longestTickGapMs)],
    ['평균 밝기 (0~255, 마지막 / 전체)', `${brightness(snapshot.lastMean)} / ${brightness(snapshot.averageMean)}`],
    [
      '검은 화면 비율',
      snapshot.blackRatio === null
        ? '-'
        : `${(snapshot.blackRatio * 100).toFixed(1)}% (${snapshot.blackCount}/${snapshot.processed}장)`,
    ],
    [
      'JS 메모리 (시작 / 현재 / 최고)',
      memory
        ? `${megabytes(memory.start)} / ${megabytes(memory.current)} / ${megabytes(memory.peak)}`
        : '이 브라우저는 지원하지 않음',
    ],
    ['탭이 가려진 시간', seconds(snapshot.hiddenMs)],
    ['가려진 동안 처리한 장수', `${snapshot.hiddenProcessed}장`],
  ]
}

export function formatSummary(snapshot: Snapshot, context: SummaryContext): string {
  const rows = summaryRows(snapshot, context).map(([label, value]) => `${label}: ${value}`)
  return ['[PC 캡처 시험 결과]', ...rows, `브라우저: ${context.userAgent}`].join('\n')
}
