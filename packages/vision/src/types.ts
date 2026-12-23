// 화면 인식 타입 계약. 규칙은 docs/planning/02-trd.md 6장.
import type { AskRoadResult, DerivedRoadName, MainWinner, RoadColor, Round, Winner } from '@scoreboard/core'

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

/** 색상 h(0~360)에서 tolerance도 안이고 채도와 밝기가 s, v(0~1) 이상이면 그 색이다. */
export interface ColorRange {
  h: number
  s: number
  v: number
  tolerance: number
}

/** 로드 판에 항상 보이는 색 동그라미. 위치는 로드 판에 대한 비율, 지름은 로드 판 너비에 대한 비율이다. */
export interface Anchor {
  color: Winner
  x: number
  y: number
  diameter: number
}

/** 숫자 견본. 밝기 0~9를 왼쪽 위부터 적은 문자열이며 크기는 readCounts의 GLYPH와 같다. */
export interface DigitTemplate {
  digit: number
  glyph: string
}

export interface ScreenProfile {
  id: string
  name: string
  version: number
  readTarget: ReadTarget
  /** 읽기 전에 로드 판을 이 크기로 맞춘다. 창 크기가 달라도 같은 기준으로 읽기 위해서다. */
  panelSize: { width: number; height: number }
  /** 한 번에 보이는 대로의 열 수 */
  columns: number
  /** 한 번에 보이는 중국점의 열 수 */
  derivedColumns: number
  scrollUnit: 'column'
  /** 꺾인 줄의 배치. 실제 화면으로 확인하지 못했으면 unverified이며 정식 지원으로 올릴 수 없다. */
  tailRule: 'straight' | 'unverified'
  /** 로드 판 안에서의 위치 */
  parts: Partial<Record<PanelPart, Region>>
  /** 화면에서 로드 판을 찾는 기준. 두 개 이상이며 왼쪽부터 적는다. 비어 있으면 사용자가 직접 맞춘다. */
  anchors: readonly Anchor[]
  /** empty는 바탕의 밝기. tolerance보다 더 다르면 무언가에 가려진 것으로 본다. */
  palette: Record<Winner, ColorRange> & { empty: { v: number; tolerance: number } }
  /** counts 영역 안에서 숫자가 놓이는 가로 범위 */
  countAreas: Record<keyof BoardCounts, readonly [from: number, to: number]>
  digits: readonly DigitTemplate[]
  /** askRoad 영역 안에서 표시의 가로 가운데 */
  askMarks: Record<MainWinner, Record<DerivedRoadName, number>> | null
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
  /** 빈칸으로 보았지만 바탕이 다 보이지 않는 칸. 무언가에 가려져 판을 놓쳤을 수 있다. */
  covered: Array<Pick<BoardCell, 'col' | 'row' | 'confidence'>>
  counts: BoardCounts | null
  derived: Record<DerivedRoadName, Array<{ col: number; row: number; color: RoadColor }>> | null
  askRoad: AskRoadResult | null
  /** cells와 covered에서 가장 낮은 신뢰도 */
  minConfidence: number
}

export type HoldReason = 'mismatch' | 'ambiguous' | 'gap-too-large' | 'low-confidence'
/** profile-off: 실행 중에 프로필이 꺼짐. not-writer: 다른 탭이 기록 권한을 가져감 */
export type LostReason = FrameEndReason | 'profile-off' | 'not-writer'
/**
 * 화면에서 판 순서를 정하지 못한 이유. unreadable: 집계를 읽지 못함. scrolled: 왼쪽 열이 이미 밀려남.
 * too-many-ties: 타이가 나온 자리가 너무 여러 가지. no-match: 잘못 읽은 칸이 있어 맞는 순서가 없음
 */
export type ReadProblem = 'unreadable' | 'scrolled' | 'too-many-ties' | 'no-match'

export type CaptureState =
  | { kind: 'idle' }
  | { kind: 'calibrating'; profileId: string }
  | { kind: 'syncing'; snapshot: BoardSnapshot }
  | { kind: 'tracking'; lastSeenAt: number }
  | { kind: 'hold'; reason: HoldReason }
  | { kind: 'lost'; reason: LostReason }

export interface BoardDiff {
  index: number
  onScreen: Pick<Round, 'winner' | 'playerPair' | 'bankerPair'> | null
  inLedger: Round | null
}

/** 화면이 읽는 자동 인식 상태. 저장하지 않는다. */
export interface CaptureSession<Preview = unknown> {
  state: CaptureState['kind']
  holdReason?: HoldReason
  lostReason?: LostReason
  profileId?: string
  preview?: Preview
  /** 공유받은 화면의 크기(화소). 첫 장면을 받은 뒤에 있다. */
  sourceSize?: { width: number; height: number }
  /** 지금 읽는 로드 판의 위치 */
  region?: Region
  isBlack: boolean
  board?: BoardSnapshot
  /** 화면에 맞는 판 순서. 둘 이상이면 사용자가 고른다. */
  candidates: Winner[][]
  /** candidates가 비어 있는 이유 */
  problem?: ReadProblem
  minConfidence?: number
  diff: BoardDiff[]
  /** 내 기록을 유지했는데 다시 달라져서 영역을 다시 맞추기를 권한다. */
  shouldRealign: boolean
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
