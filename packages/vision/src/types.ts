// 화면 인식 타입 계약. 규칙은 docs/planning/02-trd.md 6장.
import type { AskRoadResult, DerivedRoadName, RoadColor, Round, Winner } from '@scoreboard/core'

/** 브라우저의 ImageData와 모양이 같다. 이 패키지는 DOM 타입을 쓸 수 없어 따로 정의한다. */
export interface FrameImage {
  readonly width: number
  readonly height: number
  /** RGBA 순서 */
  readonly data: Uint8ClampedArray
}

export type FrameEndReason = 'user' | 'system' | 'error'

/** PC 화면 공유, 안드로이드 캡처, 영상 파일이 같은 방식으로 프레임을 넘긴다. */
export interface FrameSource {
  start(): Promise<void>
  stop(): void
  onFrame(callback: (frame: FrameImage, at: number) => void): void
  onEnd(callback: (reason: FrameEndReason) => void): void
}

/** 화면이나 로드 판에 대한 비율. 0~1 */
export interface Region {
  x: number
  y: number
  width: number
  height: number
}

export type PanelPart = 'main' | 'counts' | DerivedRoadName | 'askRoad'
export type PairPosition = 'top-left' | 'bottom-right'
export type ReadTarget = 'big_road' | 'bead_plate'

export interface ColorRange {
  h: number
  s: number
  v: number
  tolerance: number
}

export interface ScreenProfile {
  id: string
  name: string
  version: number
  readTarget: ReadTarget
  /** 한 번에 보이는 열 수 */
  columns: number
  scrollUnit: 'column'
  /** 꺾인 줄의 배치. 실제 화면으로 확인하지 못했으면 unverified이며 정식 지원으로 올릴 수 없다. */
  tailRule: 'straight' | 'unverified'
  /** 로드 판 안에서의 위치 */
  parts: Partial<Record<PanelPart, Region>>
  palette: Record<Winner | 'empty', ColorRange>
  /** 화면마다 페어 점의 위치가 다르다. 표시하지 않는 화면은 null. */
  pairMarks: { banker: PairPosition; player: PairPosition } | null
  status: 'supported' | 'experimental'
  enabled: boolean
}

export interface BoardCell {
  col: number
  row: number
  /** tie는 구슬판을 읽을 때만 나온다. 대로의 타이는 tieMark로 표시한다. */
  winner: Winner
  tieMark: boolean
  playerPair: boolean
  bankerPair: boolean
  /** 0~1 */
  confidence: number
}

export interface BoardCounts {
  total: number
  banker: number
  player: number
  tie: number
}

/** 한 장면에서 읽은 값. 읽지 못한 검산값은 null이다. */
export interface BoardSnapshot {
  cells: BoardCell[]
  counts: BoardCounts | null
  derived: Record<DerivedRoadName, Array<{ col: number; row: number; color: RoadColor }>> | null
  askRoad: AskRoadResult | null
  minConfidence: number
}

export type HoldReason = 'mismatch' | 'ambiguous' | 'gap-too-large' | 'low-confidence'

export type CaptureState =
  | { kind: 'idle' }
  | { kind: 'calibrating'; profileId: string }
  | { kind: 'syncing'; snapshot: BoardSnapshot }
  | { kind: 'tracking'; lastSeenAt: number }
  | { kind: 'hold'; reason: HoldReason }
  | { kind: 'lost'; reason: FrameEndReason }

export interface BoardDiff {
  index: number
  onScreen: Pick<Round, 'winner' | 'playerPair' | 'bankerPair'> | null
  inLedger: Round | null
}

/** 화면이 읽는 자동 인식 상태. 저장하지 않는다. */
export interface CaptureSession<Preview = unknown> {
  state: CaptureState['kind']
  holdReason?: HoldReason
  lostReason?: FrameEndReason
  profileId?: string
  preview?: Preview
  isBlack: boolean
  board?: BoardSnapshot
  /** 화면에 맞는 판 순서. 둘 이상이면 사용자가 고른다. */
  candidates: Winner[][]
  minConfidence?: number
  diff: BoardDiff[]
  relation?: 'continues' | 'differs'
  lastSeenAt?: number
}

export interface Calibration {
  id: string
  profileId: string
  /** 화면 크기에 대한 로드 판 전체의 위치 */
  region: Region
  sourceSize: { width: number; height: number }
  savedAt: number
}
