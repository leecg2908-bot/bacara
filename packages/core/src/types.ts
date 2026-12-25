// 공통 타입 계약. 필드는 specs/domain/resources.yaml과 같아야 하며 types.test.ts가 확인한다.
// RoadCell과 BigRoadCell은 nine-road-baccarat-lab(MIT)의 src/types.ts에서 가져왔다.

export type Winner = 'banker' | 'player' | 'tie'
export type MainWinner = Exclude<Winner, 'tie'>
export type RoundSource = 'manual' | 'auto' | 'confirmed'

export interface Round {
  id: string
  winner: Winner
  playerPair: boolean
  bankerPair: boolean
  /** 딜 순서(플레이어1, 뱅커1, 플레이어2, 뱅커2[, 플레이어3][, 뱅커3])의 카드 값 0~9. 0은 10/J/Q/K. 인식되었을 때만 있다. */
  cards?: number[]
  source: RoundSource
  /** UTC 밀리초 */
  recordedAt: number
}

/** 로드 계산에 필요한 값만 받는다. */
export type RoadInput = Pick<Round, 'id' | 'winner' | 'playerPair' | 'bankerPair'>

export interface Shoe {
  id: string
  title: string
  status: 'active' | 'closed'
  rounds: Round[]
  startedAt: number
  updatedAt: number
  revision: number
  schemaVersion: 1
  /** 숨김 표시 */
  deletedAt?: number
  /** 충돌로 만든 사본의 원본 ID. 기기에만 저장하고 서버로 보내지 않는다. */
  conflictOf?: string
}

/** 수동 입력, 자동 인식, 확인 요청 해결이 모두 이 명령을 거친다. */
export type LedgerCommand =
  | { type: 'append'; rounds: Round[] }
  | { type: 'edit'; roundId: string; patch: Partial<Pick<Round, 'winner' | 'playerPair' | 'bankerPair'>> }
  | { type: 'insert'; beforeId: string; round: Round }
  | { type: 'remove'; roundId: string }
  | { type: 'replaceAll'; rounds: Round[] }
  | { type: 'undo' }

/** 뱅커와 플레이어가 아니라 모양이 규칙적인지를 나타낸다. */
export type RoadColor = 'red' | 'blue'

export interface RoadCell<T = Winner | RoadColor> {
  row: number
  col: number
  value: T
  sourceIndex: number
}

export interface BigRoadCell extends RoadCell<Winner> {
  tieCount: number
  playerPair: boolean
  bankerPair: boolean
  roundIds: string[]
}

export type DerivedRoadName = 'eye' | 'small' | 'cockroach'

export interface Roads extends Record<DerivedRoadName, Array<RoadCell<RoadColor>>> {
  beadPlate: Array<RoadCell<Winner>>
  bigRoad: BigRoadCell[]
}

export type AskRoadOutcome = Record<DerivedRoadName, RoadColor | null>
export type AskRoadResult = Record<MainWinner, AskRoadOutcome>

/** 가상 판을 넣었을 때 각 로드의 마지막 칸. 칸이 생기지 않으면 null. */
export type AskRoadPreview = Record<MainWinner, Record<DerivedRoadName, { row: number; col: number } | null>>

export interface AskRoad extends AskRoadResult {
  previewCells: AskRoadPreview
}

export interface ShoeStats {
  roundCount: number
  bankerCount: number
  playerCount: number
  tieCount: number
  bankerPairCount: number
  playerPairCount: number
  /** 최근 6판 */
  recentRounds: Round[]
}

export type Locale = 'ko' | 'en' | 'zh-Hans'

export interface Settings {
  locale: Locale
  /** latin은 B/P/T, hanzi는 庄/闲/和 */
  markStyle: 'latin' | 'hanzi'
  haptics: boolean
  leftHanded: boolean
  shortcutsEnabled: boolean
  holdSound: boolean
  onboardingAcceptedAt?: number
}

export interface DeviceStatus {
  saveState: 'saving' | 'saved' | 'failed'
  /** 이 탭이 기록 권한을 가졌는지 */
  isWriter: boolean
  isOnline: boolean
  canCapture: boolean
  canFloat: boolean
  platform: 'desktop-web' | 'mobile-web' | 'android'
}

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'failed'
  lastSyncedAt?: number
  pendingCount: number
}

export interface LoginRequest {
  email: string
  code: string
  attemptsRemaining: number
  expiresAt: number
}

export interface Account {
  /** 서버 기록의 주인. 같은 이메일로 다시 만든 계정은 다르다. */
  id: string
  email: string
  locale: Locale
  plan: 'free' | 'pro'
}
