// 화면 테스트와 데모에서 쓰는 가짜 자동 인식. 상태를 바로 넣고, 누른 결과는 다음 상태로만 옮긴다.
import { SCREEN_PROFILES, lowestConfidence } from '@scoreboard/vision'
import type { BoardSnapshot, Calibration, CaptureSession, ScreenProfile } from '@scoreboard/vision'
import type { CaptureService, CalibrationStore, ProfileStore, Readable } from '../state/types.ts'

export type FakeSession = CaptureSession<MediaStream>

export interface FakeCaptureOptions {
  capture?: Partial<FakeSession>
  calibrations?: Calibration[]
  profiles?: readonly ScreenProfile[]
}

type Store = <T>(initial: T) => Readable<T> & { set(value: T): void }

const IDLE: FakeSession = { state: 'idle', isHandPlaced: false, isBlack: false, isCovered: false, candidates: [], diff: [], shouldRealign: false }

export function fakeCapture(options: FakeCaptureOptions, store: Store) {
  const session = store<FakeSession>({ ...IDLE, ...options.capture })
  const calibrations = store<readonly Calibration[]>(options.calibrations ?? [])
  const profiles = store<readonly ScreenProfile[]>(options.profiles ?? SCREEN_PROFILES)
  const newShoeListeners = new Set<Parameters<CaptureService['onNewShoe']>[0]>()
  let savedAreas = 0
  const patch = (value: Partial<FakeSession>) => session.set({ ...session.getSnapshot(), ...value })
  const start = async () => {
    session.set({ ...IDLE, state: 'tracking', profileId: session.getSnapshot().profileId })
    return null
  }

  const capture: CaptureService = {
    getSnapshot: session.getSnapshot,
    subscribe: session.subscribe,
    async selectScreen(profileId) {
      session.set({ ...IDLE, state: 'calibrating', profileId, sourceSize: { width: 1280, height: 720 }, region: { x: 0.2, y: 0.6, width: 0.5, height: 0.25 } })
      return 'started'
    },
    setProfile: (profileId) => patch({ profileId }),
    setRegion: (region) => patch({ region, isHandPlaced: true }),
    locate: async () => true,
    confirmRegion: () => patch({ state: 'syncing' }),
    adjustRegion: () => patch({ state: 'calibrating', holdReason: undefined, diff: [] }),
    correctCell(fix) {
      const { board } = session.getSnapshot()
      if (!board) return
      const others = board.cells.filter((cell) => cell.col !== fix.col || cell.row !== fix.row)
      const cells: BoardSnapshot['cells'] = fix.winner ? [...others, { ...fix, winner: fix.winner, confidence: 1 }] : others
      const covered = board.covered.filter((cell) => cell.col !== fix.col || cell.row !== fix.row)
      patch({ board: { ...board, cells, covered, minConfidence: lowestConfidence({ cells, covered }) } })
    },
    confirmBoard: start,
    resolveHold: start,
    stop: () => session.set(IDLE),
    onNewShoe(listener) {
      newShoeListeners.add(listener)
      return () => newShoeListeners.delete(listener)
    },
  }
  const calibrationStore: CalibrationStore = {
    getSnapshot: calibrations.getSnapshot,
    subscribe: calibrations.subscribe,
    save: async (area) => calibrations.set([{ ...area, id: `area-${(savedAreas += 1)}`, savedAt: Date.now() }, ...calibrations.getSnapshot()]),
    restore: async (area) => calibrations.set([area, ...calibrations.getSnapshot()].sort((a, b) => b.savedAt - a.savedAt)),
    remove: async (id) => calibrations.set(calibrations.getSnapshot().filter((area) => area.id !== id)),
  }
  const profileStore: ProfileStore = { getSnapshot: profiles.getSnapshot, subscribe: profiles.subscribe, refresh: async () => {} }

  return {
    services: { capture, calibrations: calibrationStore, profiles: profileStore },
    session,
    profiles,
    /** 자동 인식이 새 슈를 시작했을 때처럼 알린다. */
    announceNewShoe: (undo: () => Promise<void> = async () => {}, mayMissRounds = false) =>
      newShoeListeners.forEach((listener) => listener(undo, mayMissRounds)),
  }
}
