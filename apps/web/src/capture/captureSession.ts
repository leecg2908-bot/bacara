// 화면 공유부터 자동 기록까지의 상태 (사용자 플로우 3, 5~7장). 화면 이미지는 이 파일에 오지 않는다.
import type { Round, RoundSource, Winner } from '@scoreboard/core'
import { MIN_CONFIDENCE, connectScreen, createReconciler, roundCells, screenRounds, signatureOf } from '@scoreboard/vision'
import type { BoardSnapshot, CaptureSession, HoldAction, LostReason, Reconciler, Region, ScreenProfile, ScreenRound } from '@scoreboard/vision'
import { findCalibration } from '../storage/calibrationStore.ts'
import type { CalibrationStore, CaptureService, DeviceStatusStore, ProfileStore, Recorder } from '../state/types.ts'
import { createValue } from '../state/value.ts'
import { createCellFixes, type CellFixes } from './cellFixes.ts'
import type { ScreenReading } from './protocol.ts'
import type { OpenScreen, ScreenReader } from './screenReader.ts'

export interface CaptureSessionOptions {
  openScreen: OpenScreen
  recorder: Recorder
  device: DeviceStatusStore
  calibrations: CalibrationStore
  profiles: ProfileStore
  now: () => number
  newId: () => string
}

type Session = CaptureSession<MediaStream>
type Size = ScreenReading['sourceSize']

/** 화면 공유 한 번 동안만 쓰는 값 */
interface Share {
  reader: ScreenReader
  profile: ScreenProfile
  size: Size | null
  region: Region | null
  turn: number
  fixes: CellFixes
  /** 로드 판을 찾은 화면의 크기. 크기가 바뀌면 다시 찾는다. */
  placedFor: Size | null
  blackFrames: number
  /** 마지막에 읽은 값. 고친 칸을 적용하기 전 */
  raw: BoardSnapshot | null
  /** 같은 결과가 이어진 장면. 최근 것이 뒤에 있다. */
  stable: BoardSnapshot[]
  reconciler: Reconciler
  /** 마지막으로 화면과 기록이 같았던 때 */
  settledAt: number
  /** 마지막으로 화면을 제대로 읽은 때 */
  seenAt: number
  searchedAt: number
  checkedAt: number
  /** 확인 요청에서 내 기록을 유지했다. */
  kept: boolean
  /** 자동으로 시작한 새 슈를 되돌렸다. 화면에 새 판이 나올 때까지 다시 시작하지 않는다. */
  ignoresEmpty: boolean
  /** 새 슈로 바꾸는 중. 그동안의 장면은 판단하지 않는다. */
  switching: boolean
}

const IDLE: Session = { state: 'idle', isBlack: false, candidates: [], diff: [], shouldRealign: false }
const STABLE_FRAMES = 3
/** 공유를 시작한 직후의 검은 장면을 막힌 화면으로 보지 않는다. */
const BLACK_FRAMES = 3
/** 화면을 이만큼 읽지 못하면 자동 기록 중이라고 하지 않는다. */
const UNREADABLE_MS = 30_000
/** 화면과 기록이 이만큼 어긋나 있으면 창이 움직인 것일 수 있어 로드 판을 다시 찾는다. */
const SEARCH_AFTER_MS = 3000
const SEARCH_EVERY_MS = 5000
const PROFILE_CHECK_MS = 5 * 60_000
/** 다시 찾은 위치가 판 너비의 이 비율보다 적게 다르면 재는 오차로 본다. */
const MOVED = 0.001

const sameSize = (a: Size | undefined, b: Size) => a?.width === b.width && a.height === b.height
const edgesOf = ({ x, y, width, height }: Region) => [x, y, x + width, y + height]

/** 찾지 못했을 때 사용자가 끌어 맞추기 시작할 자리. 로드 판과 비율이 같다. */
function middleOf(size: Size, { panelSize }: ScreenProfile): Region {
  const shape = (size.width / size.height) * (panelSize.height / panelSize.width)
  const width = Math.min(0.6, 0.6 / shape)
  const height = width * shape
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height }
}

export function createCaptureSession(options: CaptureSessionOptions): CaptureService & { dispose(): void } {
  const { openScreen, recorder, device, calibrations, profiles, now, newId } = options
  const session = createValue<Session>(IDLE)
  const newShoeListeners = new Set<(undo: () => Promise<void>) => void>()
  let share: Share | null = null
  /** 선택 창이 열린 사이에 그만두었는지 알아내는 번호 */
  let attempts = 0

  const stateNow = () => session.getSnapshot().state
  const patch = (values: Partial<Session>) => session.set({ ...session.getSnapshot(), ...values })
  const rounds = (): readonly Round[] => recorder.getSnapshot().shoe?.rounds ?? []
  const profileOf = (id: string) => profiles.getSnapshot().find((profile) => profile.id === id)
  const isRecording = () => stateNow() === 'tracking' || stateNow() === 'hold'
  const newRound = (seen: ScreenRound, source: RoundSource): Round => ({ ...seen, id: newId(), source, recordedAt: now() })

  function read(mine: Share) {
    mine.turn += 1
    mine.stable = []
    mine.reader.read({ profileId: mine.profile.id, region: mine.region, keepsFrame: !isRecording(), turn: mine.turn })
  }

  function move(mine: Share, region: Region) {
    mine.region = region
    patch({ region })
    read(mine)
  }

  function lose(reason: LostReason) {
    if (!share) return
    const { profile, seenAt, reader } = share
    const lastSeenAt = isRecording() ? seenAt : undefined
    share = null
    reader.stop()
    session.set({ ...IDLE, state: 'lost', lostReason: reason, profileId: profile.id, lastSeenAt })
  }

  // 영역 맞추기와 결과 확인

  async function place(mine: Share) {
    if (!mine.size) return
    const saved = findCalibration(calibrations.getSnapshot(), mine.profile.id, mine.size)
    const found = await mine.reader.locate(mine.profile.id, saved?.region)
    if (share !== mine || stateNow() !== 'calibrating') return
    move(mine, found ?? saved?.region ?? middleOf(mine.size, mine.profile))
    if (saved) confirmRegion()
  }

  /** 로드 판을 다시 찾는다. 찾지 못하면 영역을 그대로 둔다. */
  async function find(mine: Share): Promise<boolean> {
    const found = await mine.reader.locate(mine.profile.id, mine.region ?? undefined)
    if (!found || share !== mine || isRecording()) return false
    mine.fixes.clear()
    move(mine, found)
    return true
  }

  function confirmRegion() {
    const mine = share
    const { state, isBlack } = session.getSnapshot()
    if (!mine?.region || !mine.size || state !== 'calibrating' || isBlack) return
    // 저장하지 못해도 이번 연결에는 쓸 수 있다.
    calibrations.save({ profileId: mine.profile.id, region: mine.region, sourceSize: mine.size }).catch(() => {})
    mine.stable = []
    patch({ state: 'syncing' })
  }

  function showBoard(mine: Share, board: BoardSnapshot) {
    patch({ board, minConfidence: board.minConfidence, problem: undefined, relation: undefined, ...connectScreen(board, rounds(), mine.profile) })
  }

  function prepare(mine: Share, { sourceSize, isBlack, board, turn }: ScreenReading) {
    const shown = session.getSnapshot()
    mine.blackFrames = isBlack ? mine.blackFrames + 1 : 0
    const blocked = mine.blackFrames >= BLACK_FRAMES
    if (blocked !== shown.isBlack || !sameSize(shown.sourceSize, sourceSize)) patch({ isBlack: blocked, sourceSize })
    if (isBlack) return
    if (!mine.placedFor) void place(mine)
    else if (!sameSize(mine.placedFor, sourceSize)) void find(mine)
    mine.placedFor = sourceSize
    if (!board || turn !== mine.turn) return
    mine.raw = board
    const fixed = mine.fixes.apply(board)
    const last = mine.stable.at(-1)
    mine.stable = last && signatureOf(last) === signatureOf(fixed) ? [...mine.stable, fixed].slice(-STABLE_FRAMES) : [fixed]
    // 결과를 확인하는 동안 한 장만 다르게 읽힌 것으로 화면이 바뀌지 않게 한다.
    if (stateNow() === 'syncing' && shown.board && mine.stable.length < STABLE_FRAMES) return
    showBoard(mine, fixed)
  }

  // 자동 기록과 확인 요청

  function startTracking(mine: Share) {
    mine.reconciler = createReconciler(mine.profile)
    mine.settledAt = mine.seenAt = now()
    mine.kept = false
    mine.ignoresEmpty = false
    session.set({ ...IDLE, state: 'tracking', profileId: mine.profile.id, sourceSize: mine.size ?? undefined, region: mine.region ?? undefined })
    read(mine)
  }

  function resume(mine: Share) {
    mine.settledAt = now()
    if (stateNow() !== 'hold') return
    patch({ state: 'tracking', holdReason: undefined, candidates: [], diff: [], board: undefined, shouldRealign: false, lastSeenAt: undefined })
  }

  function hold(mine: Share, { reason, candidates, diff }: Omit<HoldAction, 'type'>) {
    const keyOf = (value: Pick<Session, 'holdReason' | 'candidates' | 'diff'>) => JSON.stringify([value.holdReason, value.candidates, value.diff])
    const shown = session.getSnapshot()
    if (shown.state === 'hold' && keyOf(shown) === keyOf({ holdReason: reason, candidates, diff })) return
    patch({ state: 'hold', holdReason: reason, candidates, diff, board: mine.stable.at(-1), shouldRealign: mine.kept, lastSeenAt: mine.seenAt })
  }

  /** 저장하지 못해 슈를 바꾸지 못하면 false. 0판이면 지금 슈를 그대로 쓴다. */
  async function startShoe(mine: Share): Promise<boolean> {
    if (rounds().length === 0) return true
    mine.switching = true
    try {
      const before = recorder.getSnapshot().shoe?.id
      const { undo } = await recorder.startNewShoe()
      if (recorder.getSnapshot().shoe?.id === before) return false
      mine.fixes.clear()
      const back = () => {
        mine.ignoresEmpty = true
        mine.reconciler.reset()
        return undo()
      }
      for (const listener of [...newShoeListeners]) listener(back)
      return true
    } finally {
      mine.switching = false
      mine.reconciler.reset()
    }
  }

  async function search(mine: Share) {
    mine.searchedAt = now()
    const found = await mine.reader.locate(mine.profile.id, mine.region ?? undefined)
    if (!found || share !== mine || !isRecording()) return
    const old = mine.region && edgesOf(mine.region)
    if (old && edgesOf(found).every((edge, index) => Math.abs(edge - (old[index] ?? 0)) <= found.width * MOVED)) return
    mine.fixes.clear()
    move(mine, found)
  }

  function follow(mine: Share, reading: ScreenReading) {
    if (mine.switching || reading.turn !== mine.turn || recorder.getSnapshot().status === 'loading') return
    const time = now()
    if (time - mine.checkedAt >= PROFILE_CHECK_MS) {
      mine.checkedAt = time
      void profiles.refresh()
    }
    const board = reading.board && mine.fixes.apply(reading.board)
    if (board) {
      mine.stable = [board]
      if (board.minConfidence >= MIN_CONFIDENCE && (board.counts || !mine.profile.parts.counts)) {
        mine.seenAt = time
        if (board.cells.length > 0) mine.ignoresEmpty = false
      }
      decide(mine, board, time)
      if (share !== mine) return
    }
    if (time - mine.settledAt >= SEARCH_AFTER_MS && time - mine.searchedAt >= SEARCH_EVERY_MS) void search(mine)
    if (stateNow() === 'tracking' && time - mine.seenAt >= UNREADABLE_MS) hold(mine, { reason: 'low-confidence', candidates: [], diff: [] })
  }

  function decide(mine: Share, board: BoardSnapshot, time: number) {
    const action = mine.reconciler.next(board, rounds(), time)
    switch (action.type) {
      case 'wait':
        return
      case 'keep':
        mine.kept = false
        return resume(mine)
      case 'append': {
        const error = recorder.dispatch({ type: 'append', rounds: action.rounds.map((round) => newRound(round, 'auto')) })
        if (!error) {
          mine.kept = false
          return resume(mine)
        }
        // 대조기는 더한 것으로 알고 있으므로 처음부터 다시 비교하게 한다.
        mine.reconciler.reset()
        if (error.reason === 'round-limit-exceeded') hold(mine, { reason: 'gap-too-large', candidates: [], diff: [] })
        return
      }
      case 'new-shoe':
        mine.settledAt = time
        if (mine.ignoresEmpty) return
        void startShoe(mine).then((started) => {
          if (started && share === mine) resume(mine)
        })
        return
      case 'hold':
        return hold(mine, action)
    }
  }

  /** 화면의 판을 기록에 옮길 모양으로 바꾼다. 사용자가 고친 칸의 판은 확인됨으로 둔다. */
  function importRounds(mine: Share, winners: readonly Winner[]): Round[] {
    const places = roundCells(winners, mine.profile.columns)
    return screenRounds(winners, mine.stable, mine.profile.columns).map((seen, index) => {
      const place = places[index]
      return newRound(seen, place && mine.fixes.has(place) ? 'confirmed' : 'auto')
    })
  }

  const append = (added: Round[]) => (added.length > 0 ? recorder.dispatch({ type: 'append', rounds: added }) : null)

  const stops = [
    device.subscribe(() => {
      if (isRecording() && !device.getSnapshot().isWriter) lose('not-writer')
    }),
    profiles.subscribe(() => {
      if (share && !profileOf(share.profile.id)?.enabled) lose('profile-off')
    }),
  ]

  function stop() {
    attempts += 1
    const reader = share?.reader
    share = null
    reader?.stop()
    session.set(IDLE)
  }

  return {
    getSnapshot: session.getSnapshot,
    subscribe: session.subscribe,

    async selectScreen(profileId) {
      const profile = profileOf(profileId)
      if (!profile?.enabled || !device.getSnapshot().canCapture) return 'failed'
      const attempt = ++attempts
      let mine: Share | null = null
      let reader: ScreenReader
      try {
        reader = await openScreen({
          onReading(reading) {
            if (!mine || share !== mine) return
            mine.size = reading.sourceSize
            if (isRecording()) follow(mine, reading)
            else prepare(mine, reading)
          },
          onEnd(reason) {
            if (mine && share === mine) lose(reason)
          },
        })
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return 'failed'
        // 크롬은 컴퓨터 설정이 화면 기록을 막으면 "Permission denied by system"으로 알린다.
        return error.message.includes('system') ? 'blocked' : 'cancelled'
      }
      if (attempt !== attempts) {
        reader.stop()
        return 'cancelled'
      }
      share?.reader.stop()
      const time = now()
      mine = share = {
        reader,
        profile,
        size: null,
        region: null,
        turn: 0,
        fixes: createCellFixes(),
        placedFor: null,
        blackFrames: 0,
        raw: null,
        stable: [],
        reconciler: createReconciler(profile),
        settledAt: time,
        seenAt: time,
        searchedAt: 0,
        checkedAt: time,
        kept: false,
        ignoresEmpty: false,
        switching: false,
      }
      session.set({ ...IDLE, state: 'calibrating', profileId, preview: reader.preview })
      read(mine)
      // 앱을 오래 열어 두었으면 그 사이에 꺼진 프로필일 수 있다.
      void profiles.refresh()
      return 'started'
    },

    setProfile(profileId) {
      const profile = profileOf(profileId)
      if (!share || !profile?.enabled || stateNow() !== 'calibrating' || profile.id === share.profile.id) return
      share.profile = profile
      share.region = null
      share.placedFor = null
      share.fixes.clear()
      session.set({ ...IDLE, state: 'calibrating', profileId, preview: share.reader.preview, sourceSize: share.size ?? undefined })
      read(share)
    },

    setRegion(region) {
      if (!share || stateNow() !== 'calibrating') return
      share.fixes.clear()
      move(share, region)
    },

    locate: async () => (share && stateNow() === 'calibrating' ? find(share) : false),

    confirmRegion,

    adjustRegion() {
      if (!share || stateNow() === 'calibrating') return
      session.set({
        ...IDLE,
        state: 'calibrating',
        profileId: share.profile.id,
        preview: share.reader.preview,
        sourceSize: share.size ?? undefined,
        region: share.region ?? undefined,
      })
      read(share)
    },

    correctCell(fix) {
      if (!share?.raw || stateNow() !== 'syncing') return
      share.fixes.add(fix, share.raw)
      const board = share.fixes.apply(share.raw)
      share.stable = [board]
      showBoard(share, board)
    },

    async confirmBoard(winners, mode) {
      const mine = share
      if (!mine || stateNow() !== 'syncing') return { reason: 'ended' }
      if (!device.getSnapshot().isWriter) return { reason: 'not-writer' }
      if (recorder.getSnapshot().status === 'loading') return { reason: 'loading' }
      const imported = importRounds(mine, winners)
      if (mode === 'new-shoe' && !(await startShoe(mine))) return { reason: 'save-failed' }
      const error = mode === 'replace' ? recorder.dispatch({ type: 'replaceAll', rounds: imported }) : append(imported.slice(rounds().length))
      if (error) return error
      if (share === mine && stateNow() === 'syncing') startTracking(mine)
      return null
    },

    async resolveHold(choice) {
      const mine = share
      if (!mine || stateNow() !== 'hold') return { reason: 'ended' }
      if (choice.type === 'new-shoe') {
        const imported = importRounds(mine, choice.winners)
        if (!(await startShoe(mine))) return { reason: 'save-failed' }
        const error = append(imported)
        if (error) return error
      } else if (choice.type === 'use-screen') {
        const own = rounds()
        const fixed = screenRounds(choice.winners, mine.stable, mine.profile.columns).map((seen, index): Round => {
          const round = own[index]
          if (round?.winner === seen.winner) return round
          return round ? { ...round, ...seen, source: 'confirmed' } : newRound(seen, 'confirmed')
        })
        const error = recorder.dispatch({ type: 'replaceAll', rounds: fixed })
        if (error) return error
      }
      if (share !== mine) return null
      mine.kept = choice.type === 'keep-mine'
      mine.reconciler.reset()
      resume(mine)
      return null
    },

    stop,

    onNewShoe(listener) {
      newShoeListeners.add(listener)
      return () => void newShoeListeners.delete(listener)
    },

    dispose() {
      for (const end of stops) end()
      stop()
      newShoeListeners.clear()
    },
  }
}
