// 저장소, 설정, 기록, 기기 상태를 한 번에 만든다. 브라우저 값은 모두 여기서 주입한다.
import { createCaptureSession } from '../capture/captureSession.ts'
import { createProfileStore } from '../capture/profileFlags.ts'
import { openBrowserScreen, type OpenScreen } from '../capture/screenReader.ts'
import { features } from '../features.ts'
import { createCalibrationStore } from '../storage/calibrationStore.ts'
import { browserChannel, closeDb, openDb, type ChannelFactory } from '../storage/db.ts'
import { createSettingsStore } from '../storage/settingsStore.ts'
import { createShoeStore, NotWriterError } from '../storage/shoeStore.ts'
import { createSyncStore } from '../storage/syncStore.ts'
import { createAccountService } from '../sync/accountService.ts'
import { createApiClient } from '../sync/apiClient.ts'
import { createSyncEngine } from '../sync/syncEngine.ts'
import { createDeviceStatus, type DeviceEnvironment } from './deviceStatus.ts'
import { createRecorder } from './recorder.ts'
import type { AndroidApp, Services, SettingsStore } from './types.ts'
import { createWriterLock, type LockManagerLike, type WriterLockOptions } from './writerLock.ts'

/** 지운 슈를 되돌릴 수 있는 시간. 되돌리기 알림도 이 값을 쓴다. */
export const UNDO_WINDOW_MS = 8000

export interface ServicesOptions {
  dbName?: string
  indexedDB?: IDBFactory | null
  now?: () => number
  newId?: () => string
  detectLocale?: () => string
  locks?: LockManagerLike
  createChannel?: ChannelFactory
  schedule?: WriterLockOptions['schedule']
  env?: DeviceEnvironment
  fetch?: typeof fetch
  openScreen?: OpenScreen
  /** 안드로이드 앱에서만 준다. 알림에 쓸 언어를 설정에서 읽는다. */
  createAndroidApp?: (settings: SettingsStore) => Promise<AndroidApp & { openScreen: OpenScreen; wasCut?: boolean; apiFetch?: typeof fetch }>
}

function browserSchedule(callback: () => void, ms: number): () => void {
  const id = setTimeout(callback, ms)
  return () => clearTimeout(id)
}

/** 저장할 곳이 없으면 다른 탭과 나눌 기록도 없다. 늘 이 탭이 기록한다. */
const ALONE: LockManagerLike = { request: async (_name, _options, callback) => callback({}) }

/** randomUUID는 보안 컨텍스트에만 있다. */
function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

export async function createServices(options: ServicesOptions = {}): Promise<Services & { dispose(): void }> {
  const {
    dbName = 'baccarat-scoreboard',
    now = Date.now,
    newId = randomId,
    detectLocale = () => navigator.languages?.[0] ?? navigator.language,
    createChannel = browserChannel,
  } = options
  let locks = 'locks' in options ? options.locks : (globalThis.navigator?.locks as LockManagerLike | undefined)
  const env = options.env ?? (window as unknown as DeviceEnvironment)
  const schedule = options.schedule ?? browserSchedule

  let db: IDBDatabase | null = null
  try {
    // 저장소 접근이 막힌 브라우저는 indexedDB를 읽는 것만으로 던질 수 있다.
    db = await openDb(dbName, 'indexedDB' in options ? options.indexedDB : globalThis.indexedDB)
  } catch {
    // 메모리에서 계속 기록하고 저장 실패로 알린다. 저장을 막은 브라우저는 잠금도 거절하므로 묻지 않는다.
    locks = ALONE
  }

  const shoes = createShoeStore({ db, now, newId, undoWindowMs: UNDO_WINDOW_MS, createChannel, locks })
  const purge = () => shoes.purgeExpired().catch(() => {})
  await purge()
  // 지우고 바로 다시 열었으면 되돌릴 시간이 남아 있다. 그 시간이 끝난 뒤 한 번 더 정리한다.
  const cancelPurge = schedule(() => void purge(), UNDO_WINDOW_MS)
  const settings = await createSettingsStore({ db, detectLocale, createChannel })
  const lock = createWriterLock({
    name: `${dbName}:writer`,
    locks,
    createChannel,
    schedule: options.schedule,
  })
  const recorder = createRecorder({ shoes, lock, now, newId })
  await recorder.ready
  const device = createDeviceStatus({
    saveState: recorder.saveState,
    writer: lock,
    claimWriter: async () => {
      await lock.claim()
      await recorder.settled()
    },
    env,
  })

  // 공간이 모자라면 브라우저가 사이트의 기록을 통째로 지울 수 있다. 판을 처음 저장하면 지우지 말아 달라고 한 번 부탁한다.
  const stopWaiting = recorder.saveState.subscribe(() => {
    if (recorder.saveState.getSnapshot() !== 'saved' || !recorder.getSnapshot().shoe?.rounds.length) return
    stopWaiting()
    env.navigator.storage?.persist?.().catch(() => {})
  })

  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const calibrations = await createCalibrationStore({ db, now, newId, createChannel })
  const profiles = createProfileStore({ fetch: send })
  const android = (await options.createAndroidApp?.(settings)) ?? null
  const capture = createCaptureSession({
    openScreen: android?.openScreen ?? options.openScreen ?? openBrowserScreen,
    wasCut: android?.wasCut,
    recorder,
    device,
    calibrations,
    profiles,
    now,
    newId,
  })

  const api = createApiClient(android?.apiFetch ?? send)
  const isVisible = () => globalThis.document?.visibilityState !== 'hidden'
  const engine = createSyncEngine({
    api,
    store: createSyncStore({ db, shoes, newId }),
    locks,
    lockName: `${dbName}:sync`,
    // 기록하는 탭은 가려져 있어도 새 판을 올린다. 계정 기능이 꺼진 앱 빌드에서는 동기화 요청을 보내지 않는다.
    canAutoSync: () => features.account && env.navigator.onLine && (isVisible() || lock.isWriter()),
    now,
    schedule,
  })
  await engine.ready
  const wake = () => {
    if (isVisible()) engine.wake()
  }
  env.addEventListener('online', wake)
  globalThis.document?.addEventListener('visibilitychange', wake)

  return {
    shoes,
    settings,
    recorder,
    device,
    account: createAccountService(api, engine),
    sync: engine,
    capture,
    calibrations,
    profiles,
    android,
    async clearDevice() {
      // 확인을 누르는 사이에 다른 탭이 가져갔으면 그 탭이 기록하는 슈까지 지워진다.
      if (!lock.isWriter()) throw new NotWriterError()
      // 자동 기록 중이면 지운 뒤에 화면의 판이 다시 들어온다.
      capture.stop()
      await recorder.reset(() => shoes.clearAll())
      await calibrations.reload()
    },
    dispose() {
      cancelPurge()
      stopWaiting()
      capture.dispose()
      env.removeEventListener('online', wake)
      globalThis.document?.removeEventListener('visibilitychange', wake)
      engine.dispose()
      device.dispose()
      recorder.dispose()
      settings.dispose()
      calibrations.dispose()
      // 예약한 저장을 마친 뒤 권한과 연결을 놓는다.
      void recorder.settled().then(() => {
        lock.dispose()
        shoes.dispose()
        if (db) closeDb(db)
      })
    },
  }
}
