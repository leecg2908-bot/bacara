// 화면과 데이터 계층 사이의 약속. 구현은 storage/와 state/에, 사용하는 쪽은 screens/에 있다.
import type { DeviceStatus, LedgerCommand, LedgerError, Round, Settings, Shoe, SyncStatus } from '@scoreboard/core'
import type { Calibration, ScreenProfile } from '@scoreboard/vision'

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
  rename(id: string, title: string): Promise<void>
  /** 목록에서 바로 숨긴다. 서버로 보낼 변경은 아직 남기지 않는다. */
  hide(id: string): Promise<void>
  restore(id: string): Promise<void>
  /** 되돌리기 시간이 끝난 뒤 완전히 지우고 outbox에 삭제를 남긴다. */
  purge(id: string): Promise<void>
  /** 되돌리기 시간이 지난 숨긴 슈를 모두 정리한다. 앱을 켤 때 부른다. */
  purgeExpired(): Promise<void>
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
}

export interface RecorderSnapshot {
  /** loading 동안에는 입력을 받지 않는다. */
  status: 'loading' | 'ready'
  /** 기록 중인 슈. 첫 판을 넣기 전에는 null일 수 있다. */
  shoe: Shoe | null
  canUndo: boolean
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

export interface CalibrationStore extends Readable<readonly Calibration[]> {
  /** 같은 프로필과 화면 크기의 영역은 하나만 남긴다. */
  save(calibration: Pick<Calibration, 'profileId' | 'region' | 'sourceSize'>): Promise<void>
  remove(id: string): Promise<void>
}

export interface Services {
  shoes: ShoeStore
  settings: SettingsStore
  recorder: Recorder
  device: DeviceStatusStore
  account: AccountService
  sync: SyncService
  /** 기기의 슈를 모두 지운다. 언어와 설정은 남긴다. */
  clearDevice(): Promise<void>
}
