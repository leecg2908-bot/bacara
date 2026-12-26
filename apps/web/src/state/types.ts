// 화면과 데이터 계층 사이의 약속. 구현은 storage/와 state/에, 사용하는 쪽은 screens/에 있다.
import type { DeviceStatus, LedgerCommand, LedgerError, MainWinner, Round, Settings, Shoe, SyncStatus, Winner } from '@scoreboard/core'
import type { Calibration, CaptureSession, Region, ScreenProfile } from '@scoreboard/vision'

export type Unsubscribe = () => void

/** React의 useSyncExternalStore에 바로 넣을 수 있는 모양. 값이 바뀔 때만 새 객체를 돌려준다. */
export interface Readable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): Unsubscribe
}

export interface ShoeStore {
  /** 숨기지 않은 슈. 최근에 시작한 순서 */
  list(): Promise<Shoe[]>
  get(id: string): Promise<Shoe | undefined>
  getActive(): Promise<Shoe | undefined>
  /** 새 슈를 만든다. 기록 중이던 슈는 같은 트랜잭션에서 닫는다. */
  create(): Promise<Shoe>
  save(shoe: Shoe): Promise<Shoe>
  close(id: string): Promise<void>
  /** 다시 기록할 수 있게 연다. 기록 중이던 다른 슈는 같은 트랜잭션에서 닫는다 (G-05). */
  reopen(id: string): Promise<Shoe | undefined>
  /** 저장된 적이 없는 슈면 거절한다. */
  rename(id: string, title: string): Promise<void>
  /** 목록에서 바로 숨긴다. 서버로 보낼 변경은 아직 남기지 않는다. 저장된 적이 없는 슈면 거절한다. */
  hide(id: string): Promise<void>
  /** 숨긴 슈를 다시 보여 준다. 그사이 완전히 지워졌으면 받은 내용으로 되살린다. */
  restore(shoe: Shoe): Promise<void>
  /** 되돌리기 시간이 끝난 뒤 완전히 지우고 outbox에 삭제를 남긴다. */
  purge(id: string): Promise<void>
  /** 되돌리기 시간이 지난 숨긴 슈를 모두 정리한다. 앱을 켤 때와 동기화를 시작할 때 부른다. */
  purgeExpired(): Promise<void>
  /**
   * 백업 파일의 슈를 넣는다. 기기에 있는 슈는 바꾸지 않고, 넣은 슈는 모두 닫힌 채로 둔다. 하나라도 실패하면 아무것도 넣지 않는다.
   * 넣은 슈의 수를 돌려준다.
   */
  importShoes(backup: readonly Shoe[]): Promise<number>
  /** 이 탭이나 다른 탭에서 저장된 슈가 바뀌면 부른다. */
  subscribe(listener: () => void): Unsubscribe
}

export interface SettingsStore extends Readable<Settings> {
  update(patch: Partial<Settings>): Promise<void>
}

export interface RoundInput {
  winner: Round['winner']
  playerPair: boolean
  bankerPair: boolean
  /** 인식한 카드 값. 있으면 판에 함께 저장한다. */
  cards?: Round['cards']
}

export interface RecorderSnapshot {
  /** loading 동안에는 입력을 받지 않는다. */
  status: 'loading' | 'ready'
  /** 기록 중인 슈. 첫 판을 넣기 전에는 null일 수 있다. */
  shoe: Shoe | null
  canUndo: boolean
  /** 저장하지 못한 판을 쥔 사이에 다른 탭이 기록을 이어 갔다. 저장된 슈가 더 새것이고, 그 판은 이 탭에만 있다. */
  isOvertaken?: boolean
  /** 저장하지 못한 판이 있는데 기록 권한이 없다. 권한을 되찾아야 저장한다. */
  needsClaim?: boolean
}

/** 기록 중인 슈 하나를 맡는다. 수동 입력과 자동 인식이 모두 이곳을 거친다. */
export interface Recorder extends Readable<RecorderSnapshot> {
  /** 한 판을 추가한다. 슈가 없으면 만든다. 실패 이유를 돌려주고 성공하면 null. */
  record(input: RoundInput, source?: Round['source']): RecorderError | null
  dispatch(command: LedgerCommand): RecorderError | null
  /** M-02의 "이 앞에 판 추가" */
  insertBefore(beforeId: string, input: RoundInput): RecorderError | null
  /** 현재 슈를 닫고 새 슈를 시작한다. 0판이면 현재 슈를 그대로 쓴다. undo는 이전 슈로 돌아간다. */
  startNewShoe(): Promise<{ undo(): Promise<void> }>
  /** 닫힌 슈를 현재 슈로 연다. 없으면 false. */
  openShoe(id: string): Promise<boolean>
  retrySave(): Promise<void>
}

export type RecorderError = LedgerError | { reason: 'not-writer' } | { reason: 'loading' }

export interface DeviceStatusStore extends Readable<DeviceStatus> {
  /** 다른 탭이 가진 기록 권한을 이 탭으로 가져온다. */
  claimWriter(): Promise<void>
}

export type AccountState = { status: 'signed-out' } | { status: 'signed-in' | 'expired'; email: string }

/** 서버에 묻는 일은 실패하면 sync/apiClient.ts의 ApiError로 거절된다. */
export interface AccountService extends Readable<AccountState> {
  /** 로그인이 살아 있는지 서버에 묻는다. 끝났으면 expired가 된다. */
  refresh(): Promise<void>
  requestCode(email: string): Promise<{ expiresAt: number }>
  verify(email: string, code: string): Promise<void>
  /** 기기 기록은 남긴다. */
  logout(everywhere: boolean): Promise<void>
  /** 계정과 서버 기록을 지운다. 기기 기록은 남긴다. */
  remove(): Promise<void>
}

export interface SyncService extends Readable<SyncStatus> {
  /** 실패해도 거절하지 않고 state로 알린다. */
  syncNow(): Promise<void>
}

/** 앱에 포함한 화면 프로필. 문제가 생긴 프로필은 config/profiles.json이 끈다. */
export interface ProfileStore extends Readable<readonly ScreenProfile[]> {
  /** 꺼진 프로필을 다시 확인한다. 읽지 못하면 지금 값을 그대로 둔다. */
  refresh(): Promise<void>
}

/** 최근에 저장한 것부터 준다. */
export interface CalibrationStore extends Readable<readonly Calibration[]> {
  /** 같은 프로필과 가로세로 비율의 영역은 하나만 남긴다. */
  save(calibration: Pick<Calibration, 'profileId' | 'region' | 'sourceSize'>): Promise<void>
  /** 지운 영역을 저장한 때까지 그대로 되돌린다. */
  restore(calibration: Calibration): Promise<void>
  remove(id: string): Promise<void>
}

/** 읽은 칸을 사용자가 고친 값. winner가 null이면 빈칸이다. */
export interface CellFix {
  col: number
  row: number
  winner: MainWinner | null
  tieMark: boolean
  playerPair: boolean
  bankerPair: boolean
}

/** continue: 현재 슈에 이어서, new-shoe: 현재 슈를 닫고 새 슈로, replace: 현재 슈의 판을 바꿔서 */
export type StartMode = 'continue' | 'new-shoe' | 'replace'

export type HoldChoice =
  | { type: 'use-screen'; winners: readonly Winner[] }
  | { type: 'keep-mine' }
  /** winners는 새 슈에 옮길 화면의 판. 순서를 정할 수 없으면 비운다. */
  | { type: 'new-shoe'; winners: readonly Winner[] }

/** save-failed: 저장하지 못해 새 슈로 바꾸지 않음. ended: 고르는 사이에 상태가 바뀜 */
export type CaptureError = RecorderError | { reason: 'save-failed' } | { reason: 'ended' }

/** 화면 공유와 자동 기록. 화면 이미지는 Worker 안에서만 다루고 여기에는 읽은 값만 온다. */
export interface CaptureService extends Readable<CaptureSession<MediaStream>> {
  /**
   * 브라우저의 화면 선택 창을 연다. 클릭 처리 안에서 바로 불러야 한다.
   * 취소하면 지금 상태를 그대로 둔다. blocked는 컴퓨터 설정에서 브라우저의 화면 기록을 막은 경우다.
   */
  selectScreen(profileId: string): Promise<'started' | 'cancelled' | 'blocked' | 'failed'>
  setProfile(profileId: string): void
  /** 영역을 맞추는 중에만 바뀐다. */
  setRegion(region: Region): void
  /** 화면에서 로드 판을 찾아 영역을 맞춘다. 찾지 못하면 false이고 영역은 그대로다. */
  locate(): Promise<boolean>
  /** 영역을 저장하고 결과 확인으로 넘어간다. */
  confirmRegion(): void
  /** 결과 확인, 자동 기록, 확인 요청에서 영역 맞추기로 돌아간다. */
  adjustRegion(): void
  /** 결과 확인에서 잘못 읽은 칸을 고친다. 고친 판의 입력 방식은 확인됨이 된다. */
  correctCell(fix: CellFix): void
  /** 읽은 판을 기록에 반영하고 자동 기록을 시작한다. 성공하면 null. */
  confirmBoard(winners: readonly Winner[], mode: StartMode): Promise<CaptureError | null>
  resolveHold(choice: HoldChoice): Promise<CaptureError | null>
  /** 공유를 끝내고 수동 입력으로 돌아간다. */
  stop(): void
  /**
   * 자동 인식이 새 슈를 시작했을 때 부른다. undo는 이전 슈로 돌아간다.
   * mayMissRounds는 확인 요청에 답하지 않았거나 화면을 5초 넘게 보지 못한 채 넘어가서 이전 슈에 빠진 판이 있을 수 있다는 뜻이다.
   */
  onNewShoe(listener: (undo: () => Promise<void>, mayMissRounds: boolean) => void): Unsubscribe
}

/** 안드로이드 앱이 웹 화면에 주는 기능. 브라우저에는 없다. */
export interface AndroidApp {
  /** 휴대폰의 앱 목록에 보이는 이름. 휴대폰의 언어를 따르므로 앱에서 고른 언어와 다를 수 있다. */
  name: string
  /** 앱이 뒤로 가고 다른 앱 위의 떠 있는 창으로 보이는 중 */
  isFloating: Readable<boolean>
  /** 다른 앱 위에 표시하는 권한이 있다. 사용자가 시스템 설정에서 언제든 바꿀 수 있다. */
  canOverlay: Readable<boolean>
  /** 그 권한의 시스템 설정을 연다. */
  allowOverlay(): void
  /** 앱을 뒤로 보내고 떠 있는 창을 띄운다. 이전에 보던 앱이 앞으로 나온다. */
  leave(): void
  openApp(): void
  /** 떠 있는 창을 닫는다. 화면 공유도 끝난다. */
  closeWindow(): void
  /** 떠 있는 창을 로드 판과 겹치지 않는 다음 자리로 옮긴다. */
  moveWindow(board: Region | undefined): void
  /** 저장할 곳을 사용자가 고른다. */
  saveFile(name: string, content: string, type: string): Promise<'saved' | 'cancelled' | 'failed'>
  /** 서버 주소가 설정된 빌드에서 네이티브 Keystore 토큰을 붙여 API를 부른다. */
  apiFetch?: typeof fetch
}

export interface Services {
  shoes: ShoeStore
  settings: SettingsStore
  recorder: Recorder
  device: DeviceStatusStore
  account: AccountService
  sync: SyncService
  capture: CaptureService
  calibrations: CalibrationStore
  profiles: ProfileStore
  /** 브라우저에서는 null */
  android: AndroidApp | null
  /** 기기의 슈와 저장된 화면 영역을 모두 지운다. 언어와 설정은 남긴다. */
  clearDevice(): Promise<void>
}
