// 화면 공유부터 자동 기록까지의 상태 (사용자 플로우 3, 5~7장). 화면 이미지는 이 파일에 오지 않는다.
import type { Round, RoundSource, Winner } from '@scoreboard/core'
import { MIN_CONFIDENCE, connectScreen, createReconciler, diffRounds, planTies, roundCells, screenRounds, signatureOf } from '@scoreboard/vision'
import type { BoardSnapshot, CaptureSession, HoldAction, LostReason, Reconciler, Region, ScreenProfile, ScreenRound } from '@scoreboard/vision'
import { findCalibration } from '../storage/calibrationStore.ts'
import type { CalibrationStore, CaptureError, CaptureService, DeviceStatusStore, ProfileStore, Recorder } from '../state/types.ts'
import { createValue } from '../state/value.ts'
import { createCellFixes, type CellFixes } from './cellFixes.ts'
import type { ScreenReading } from './protocol.ts'
import { isTooSmall, middleOf, overlapOf, sameRegion, sameSize, type Size } from './regions.ts'
import type { OpenScreen, ScreenReader } from './screenReader.ts'

export interface CaptureSessionOptions {
  openScreen: OpenScreen
  /** 앱이 화면을 읽던 중에 꺼졌다. 말없이 처음부터 시작하면 사용자는 계속 기록된 줄 안다. */
  wasCut?: boolean
  recorder: Recorder
  device: DeviceStatusStore
  calibrations: CalibrationStore
  profiles: ProfileStore
  now: () => number
  newId: () => string
}

type Session = CaptureSession<MediaStream>
type NewShoeListener = Parameters<CaptureService['onNewShoe']>[0]

/** 화면 공유 한 번 동안만 쓰는 값 */
interface Share {
  reader: ScreenReader
  profile: ScreenProfile
  size: Size | null
  region: Region | null
  /** region을 정한 화면의 크기. 크기가 바뀌면 로드 판이 그 자리에 있다고 볼 수 없어 다시 찾는다. */
  placedFor: Size | null
  /** 사용자가 마지막으로 직접 맞춘 자리 */
  byHand: Region | null
  turn: number
  fixes: CellFixes
  /** 저장된 자리를 그대로 쓰고 있고, 거기서 읽히는지는 아직 모른다. */
  isUntried: boolean
  blackFrames: number
  /** 마지막에 읽은 값. 고친 칸을 적용하기 전 */
  raw: BoardSnapshot | null
  /** 같은 결과가 이어진 장면. 최근 것이 뒤에 있다. */
  stable: readonly BoardSnapshot[]
  /** 지금 사용자에게 보여 주는 결과를 읽은 장면 */
  shown: readonly BoardSnapshot[]
  reconciler: Reconciler
  /** 기록 중인 슈. 사용자가 다른 슈로 바꾼 것을 알아낸다. */
  shoeId: string | undefined
  /** 마지막으로 화면과 기록이 같았던 자리 */
  home: { region: Region; size: Size | null } | null
  /**
   * 새 자리에서 찾은 로드 판이 같은 테이블인지 읽어 보는 중. framesLeft장 안에 알아내지 못하면 돌아간다.
   * isScrolled면 화면의 크기는 그대로이고 그 안에서 움직였다. 목록을 내렸으면 옆 테이블이 내 자리로 온다. clearFrames는 또렷하게 읽은 장면 수.
   */
  trial: { reconciler: Reconciler; framesLeft: number; clearFrames: number; isScrolled: boolean } | null
  /** 또렷하게 읽었지만 내 기록과 이어지지 않던 자리들. 나중에 같아져도 옆 테이블의 판이 늘다가 우연히 같아진 것일 수 있다. */
  others: ReadonlyArray<{ region: Region; size: Size }>
  /** 판이 적은 기록이 우연히 이어진 새 자리라 옆 테이블일 수 있다. 화면과 기록이 같아질 때까지 스스로 넣지 않고 물어본다. */
  isUnsure: boolean
  /** 마지막으로 화면과 같았던 기록. 그 뒤에 기록을 잘못 고쳤어도 화면에 남은 앞 슈를 알아본다. */
  matched: readonly Round[]
  /** 확인을 요청했을 때의 기록 */
  asked: readonly Round[]
  /** 마지막으로 화면과 기록이 같았던 때 */
  settledAt: number
  /** 마지막으로 화면을 제대로 읽은 때 */
  seenAt: number
  /** 마지막으로 화면에서 기록과 같은 판을 본 때 */
  matchedAt: number
  searchedAt: number
  /** 영역을 맞추는 동안 마지막으로 찾아 본 화면의 크기 */
  searchedFor: Size | null
  isSearching: boolean
  /** 떠 있는 창이 지금 자리를 덮고 있다. */
  isUnderWindow: boolean
  checkedAt: number
  /** 확인 요청에서 내 기록을 유지했다. */
  kept: boolean
  /** 새 슈로 바꾸는 중. 그동안의 장면은 판단하지 않는다. */
  switching: boolean
}

const IDLE: Session = { state: 'idle', isHandPlaced: false, isBlack: false, isCovered: false, candidates: [], diff: [], shouldRealign: false }
const STABLE_FRAMES = 3
/** 공유를 시작한 직후의 검은 장면을 막힌 화면으로 보지 않는다. */
const BLACK_FRAMES = 3
/** 화면을 이만큼 읽지 못하면 자동 기록 중이라고 하지 않는다. */
const UNREADABLE_MS = 30_000
/** 이보다 오래 보지 못한 사이에는 판이 하나 나왔을 수 있다. 결과를 보여 주느라 가리는 것은 이보다 짧다. */
const UNSEEN_MS = 5000
/** 화면과 기록이 이만큼 어긋나 있으면 창이 움직인 것일 수 있어 로드 판을 다시 찾는다. */
const SEARCH_AFTER_MS = 3000
const SEARCH_EVERY_MS = 5000
const PROFILE_CHECK_MS = 5 * 60_000
/** 내 기록을 유지한 뒤 이만큼은 다시 묻지 않는다. */
const KEPT_MS = 5000
/** 원래 자리와 이만큼 겹치면 같은 자리를 다시 잰 것이다. */
const SAME_PLACE = 0.95
/** 이만큼 겹치면 내 로드 판이 조금 움직였을 수 있다. 목록을 내렸으면 옆 테이블도 이만큼 가까이 온다. */
const NEARBY = 0.5
/** 이보다 판이 적으면 다른 테이블의 기록과 우연히 이어질 수 있다. */
const ENOUGH_ROUNDS = 5
/** 읽어 보는 사이에 새 판이 나와도 같은 결과가 이어질 만큼 */
const TRIAL_FRAMES = 2 * STABLE_FRAMES + 1

const samePairs = (a: ScreenRound, b: ScreenRound) => a.playerPair === b.playerPair && a.bankerPair === b.bankerPair

/**
 * 가운데 판이 빠졌거나 더 있는 기록에서, 화면의 판마다 같은 판인 내 기록을 찾는다. 없으면 undefined.
 * 승패가 같은 판을 가장 많이 잇고, 그런 방법이 여럿이면 화면에서 알 수 있는 페어(isKnown)까지 같은 것이 많은 쪽을 고른다.
 */
function matchRounds(onScreen: readonly ScreenRound[], own: readonly Round[], isKnown: (index: number) => boolean): Array<Round | undefined> {
  const gainOf = (index: number, round: Round | undefined) => {
    const seen = onScreen[index]
    if (!seen || seen.winner !== round?.winner) return 0
    return onScreen.length + 1 + (isKnown(index) && samePairs(seen, round) ? 1 : 0)
  }
  /** best[i][j]: 화면의 i번째와 기록의 j번째부터 끝까지 이은 점수 */
  const best = Array.from({ length: onScreen.length + 1 }, () => new Array<number>(own.length + 1).fill(0))
  const scoreAt = (index: number, at: number) => best[index]?.[at] ?? 0
  for (let index = onScreen.length - 1; index >= 0; index -= 1) {
    for (let at = own.length - 1; at >= 0; at -= 1) {
      const gain = gainOf(index, own[at])
      best[index]![at] = Math.max(scoreAt(index + 1, at), scoreAt(index, at + 1), gain > 0 ? gain + scoreAt(index + 1, at + 1) : 0)
    }
  }
  let at = 0
  return onScreen.map((_, index) => {
    while (at < own.length && scoreAt(index, at) === scoreAt(index, at + 1)) at += 1
    const gain = gainOf(index, own[at])
    if (gain === 0 || scoreAt(index, at) !== gain + scoreAt(index + 1, at + 1)) return undefined
    at += 1
    return own[at - 1]
  })
}

export function createCaptureSession(options: CaptureSessionOptions): CaptureService & { dispose(): void } {
  const { openScreen, wasCut, recorder, device, calibrations, profiles, now, newId } = options
  const session = createValue<Session>(wasCut ? { ...IDLE, state: 'lost', lostReason: 'system' } : IDLE)
  const newShoeListeners = new Set<NewShoeListener>()
  let share: Share | null = null
  /** 선택 창이 열린 사이에 그만두었는지 알아내는 번호 */
  let attempts = 0

  const stateNow = () => session.getSnapshot().state
  const patch = (values: Partial<Session>) => session.set({ ...session.getSnapshot(), ...values })
  const rounds = (): readonly Round[] => recorder.getSnapshot().shoe?.rounds ?? []
  const profileOf = (id: string) => profiles.getSnapshot().find((profile) => profile.id === id)
  const isRecording = () => stateNow() === 'tracking' || stateNow() === 'hold'
  const newRound = (seen: ScreenRound, source: RoundSource): Round => ({ ...seen, id: newId(), source, recordedAt: now() })
  /** 직접 맞춘 자리도 화면의 크기가 바뀌면 맞는지 알 수 없다. */
  const placeOf = ({ region, byHand, placedFor, size }: Share) => ({
    region: region ?? undefined,
    isHandPlaced: region !== null && region === byHand && size !== null && sameSize(placedFor, size),
  })

  /** 같은 결과가 이어지면 모으고, 달라지면 처음부터 다시 모은다. 페어는 모은 장면의 다수결로 정한다. */
  function collect(mine: Share, board: BoardSnapshot) {
    const last = mine.stable.at(-1)
    mine.stable = last && signatureOf(last) === signatureOf(board) ? [...mine.stable, board].slice(-STABLE_FRAMES) : [board]
  }

  function read(mine: Share) {
    mine.turn += 1
    mine.stable = []
    mine.reader.read({ profileId: mine.profile.id, region: mine.region, keepsFrame: !isRecording(), turn: mine.turn })
  }

  function move(mine: Share, region: Region, size = mine.size) {
    mine.region = region
    mine.placedFor = size
    patch(placeOf(mine))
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
    const { profile, size, byHand } = mine
    if (!size) return
    const saved = findCalibration(calibrations.getSnapshot(), profile.id, size)
    if (saved) {
      mine.isUntried = true
      move(mine, saved.region)
      return confirmRegion()
    }
    const found = await mine.reader.locate(profile.id)
    // 찾는 사이에 사용자가 직접 맞췄으면 늦게 온 답으로 덮지 않는다.
    if (share !== mine || mine.profile !== profile || mine.byHand !== byHand || stateNow() !== 'calibrating') return
    if (found) move(mine, found.region, found.sourceSize)
    else move(mine, middleOf(size, profile), size)
  }

  /** 로드 판을 다시 찾는다. 찾지 못하면 영역을 그대로 둔다. */
  async function find(mine: Share): Promise<boolean> {
    const { profile, byHand } = mine
    const found = await mine.reader.locate(profile.id, mine.region ?? undefined)
    // 느린 휴대폰에서는 답을 기다리는 사이에 사용자가 직접 맞출 수 있다.
    if (!found || share !== mine || mine.profile !== profile || mine.byHand !== byHand || isRecording()) return false
    mine.fixes.clear()
    move(mine, found.region, found.sourceSize)
    return true
  }

  /** 저장하지 못해도 이번 연결에는 쓸 수 있다. */
  function saveRegion({ profile, region, placedFor }: Share) {
    if (!region || !placedFor || findCalibration(calibrations.getSnapshot(), profile.id, placedFor)?.region === region) return
    calibrations.save({ profileId: profile.id, region, sourceSize: placedFor }).catch(() => {})
  }

  function confirmRegion() {
    const mine = share
    const { state, isBlack } = session.getSnapshot()
    if (!mine?.region || !mine.size || state !== 'calibrating' || isBlack) return
    saveRegion(mine)
    mine.stable = []
    patch({ state: 'syncing' })
  }

  function showBoard(mine: Share, board: BoardSnapshot) {
    mine.shown = mine.stable
    const { region, size, profile } = mine
    const { problem, ...found } = connectScreen(board, rounds(), profile)
    const tiePlan = (problem === 'too-many-ties' && planTies(board, profile)) || undefined
    // 작은 화면에서 사라졌을 수 있는 타이 때문에 물을 수도 없으면, 다음 슈를 기다리지 않아도 창을 키우면 풀린다.
    const isFaded = problem === 'too-many-ties' && !tiePlan && board.cells.some((cell) => cell.faintTie)
    const isMisread = problem === 'unreadable' || problem === 'no-match' || isFaded
    const isSmall = region !== null && size !== null && isTooSmall(region, size, profile)
    patch({ board, minConfidence: board.minConfidence, relation: undefined, ...found, problem: isMisread && isSmall ? 'too-small' : problem, tiePlan })
  }

  /** 화면을 돌린 직후에는 로드 판이 아직 없을 수 있어 찾을 때까지 되풀이한다. 크기가 또 바뀌면 기다리지 않고 찾는다. */
  async function findAgain(mine: Share, size: Size) {
    if (mine.isSearching || (sameSize(mine.searchedFor, size) && now() - mine.searchedAt < SEARCH_EVERY_MS)) return
    mine.isSearching = true
    mine.searchedAt = now()
    mine.searchedFor = size
    await find(mine)
    mine.isSearching = false
  }

  function prepare(mine: Share, { isBlack, isCovered, board, turn }: ScreenReading) {
    const { size } = mine
    const shown = session.getSnapshot()
    mine.blackFrames = isBlack ? mine.blackFrames + 1 : 0
    const blocked = mine.blackFrames >= BLACK_FRAMES
    if (blocked !== shown.isBlack || isCovered !== shown.isCovered || (size && !sameSize(shown.sourceSize, size))) {
      patch({ isBlack: blocked, isCovered, sourceSize: size ?? undefined, ...placeOf(mine) })
    }
    // 앱이 화면을 다 가리고 있으면 찾을 로드 판도 아직 보이지 않는다.
    if (!size || isBlack || (isCovered && !mine.placedFor)) return
    if (!mine.placedFor) {
      mine.placedFor = size
      void place(mine)
    } else if (!sameSize(mine.placedFor, size)) void findAgain(mine, size)
    if (!board || turn !== mine.turn) return
    mine.raw = board
    const fixed = mine.fixes.apply(board)
    collect(mine, fixed)
    // 결과를 확인하는 동안 한 장만 다르게 읽힌 것으로 화면이 바뀌지 않게 한다.
    if (stateNow() === 'syncing' && shown.board && mine.stable.length < STABLE_FRAMES) return
    showBoard(mine, fixed)
    // 저장한 뒤에 창이 움직였으면 저장된 자리에서는 읽히지 않는다. 사용자가 고치는 중에 자리가 바뀌지 않게 처음 한 번만 찾는다.
    if (mine.isUntried && session.getSnapshot().problem) void find(mine)
    mine.isUntried = false
  }

  // 자동 기록과 확인 요청

  /** confirmed는 기록 가운데 사용자가 화면과 같다고 확인한 판 수 */
  function startTracking(mine: Share, confirmed: number) {
    mine.reconciler = createReconciler(mine.profile)
    // 화면보다 먼저 입력한 판은 화면에 나올 때까지 기다린다.
    mine.reconciler.agree(rounds().slice(0, confirmed))
    mine.shoeId = recorder.getSnapshot().shoe?.id
    mine.home = mine.region && { region: mine.region, size: mine.placedFor }
    mine.trial = null
    mine.others = []
    mine.isUnsure = false
    mine.matched = rounds().slice(0, confirmed)
    mine.isUnderWindow = false
    mine.settledAt = mine.seenAt = mine.matchedAt = now()
    mine.kept = false
    saveRegion(mine)
    const { isCovered } = session.getSnapshot()
    session.set({ ...IDLE, state: 'tracking', isCovered, profileId: mine.profile.id, sourceSize: mine.size ?? undefined, ...placeOf(mine) })
    read(mine)
  }

  function resume(mine: Share) {
    mine.settledAt = now()
    if (stateNow() !== 'hold') return
    patch({ state: 'tracking', holdReason: undefined, candidates: [], diff: [], isLastTyped: undefined, board: undefined, shouldRealign: false, lastSeenAt: undefined })
  }

  /** 지금 자리에 내 테이블이 있다. */
  function stay(mine: Share) {
    mine.placedFor = mine.size
    mine.home = mine.region && { region: mine.region, size: mine.size }
  }

  const isHere = ({ region, size }: Share, other: Share['others'][number]) =>
    region !== null && size !== null && sameSize(other.size, size) && overlapOf(other.region, region) >= SAME_PLACE
  /** 전에 내 테이블이 아니었던 자리를 보고 있다. */
  const isElsewhere = (mine: Share) => mine.others.some((other) => isHere(mine, other))
  /** 지금 자리의 로드 판은 내 기록과 이어지지 않는다. */
  function remember(mine: Share) {
    const { region, size } = mine
    if (region && size && !isElsewhere(mine)) mine.others = [...mine.others, { region, size }]
  }
  /** 지금 자리의 로드 판이 내 테이블인 것이 확실하다. */
  function trust(mine: Share) {
    mine.others = mine.others.filter((other) => !isHere(mine, other))
    mine.isUnsure = false
  }

  /** 확인을 요청한 뒤에 사용자가 기록을 물은 화면과 같게 고쳤다. */
  function isAnswered(mine: Share) {
    const own = rounds()
    const isAsked = own.length === mine.asked.length && continues(mine.asked.map(({ winner }) => winner), own)
    return !isAsked && session.getSnapshot().candidates.some((winners) => winners.length === own.length && continues(winners, own))
  }

  /** 화면과 기록이 같다. */
  function settle(mine: Share) {
    mine.matchedAt = now()
    mine.matched = rounds()
    stay(mine)
    if (rounds().length >= ENOUGH_ROUNDS || isAnswered(mine)) trust(mine)
    // 둘 다 비어 있는 것만으로는 내 테이블인지 알 수 없다.
    if (rounds().length > 0 && !isElsewhere(mine)) mine.isUnsure = false
    mine.kept = false
    resume(mine)
  }

  function hold(mine: Share, { reason, candidates, diff, isLastTyped }: Omit<HoldAction, 'type'>) {
    // settledAt은 화면과 기록이 다른 동안 바뀌지 않으므로 내 기록을 유지한 때와 같다.
    if (mine.kept && now() - mine.settledAt < KEPT_MS) return
    mine.shown = mine.stable
    const keyOf = (value: Pick<Session, 'holdReason' | 'candidates' | 'diff' | 'isLastTyped'>) => JSON.stringify([value.holdReason, value.candidates, value.diff, value.isLastTyped])
    const shown = session.getSnapshot()
    if (shown.state === 'hold' && keyOf(shown) === keyOf({ holdReason: reason, candidates, diff, isLastTyped })) return
    mine.asked = rounds()
    patch({ state: 'hold', holdReason: reason, candidates, diff, isLastTyped, board: mine.stable.at(-1), shouldRealign: mine.kept, lastSeenAt: mine.seenAt })
  }

  /** 0판이면 지금 슈를 그대로 쓴다. 저장하지 못하거나 그사이에 연결이 끝나면 슈를 바꾸지 않고 이유를 돌려준다. */
  async function startShoe(mine: Share, mayMissRounds = false): Promise<CaptureError | null> {
    if (rounds().length > 0) {
      const state = stateNow()
      const before = recorder.getSnapshot().shoe?.id
      mine.switching = true
      const { undo } = await recorder.startNewShoe().finally(() => {
        mine.switching = false
      })
      if (recorder.getSnapshot().shoe?.id === before) return { reason: 'save-failed' }
      if (share !== mine || stateNow() !== state) {
        await undo()
        return { reason: 'ended' }
      }
      for (const listener of [...newShoeListeners]) listener(undo, mayMissRounds)
    }
    mine.reconciler = createReconciler(mine.profile)
    mine.shoeId = recorder.getSnapshot().shoe?.id
    return null
  }

  async function search(mine: Share) {
    // 새 장면이 오지 않는 동안에는 답도 오지 않으므로 하나만 기다린다.
    if (mine.isSearching) return
    mine.isSearching = true
    mine.searchedAt = now()
    const found = await mine.reader.locate(mine.profile.id, mine.home?.region)
    mine.isSearching = false
    const { home, region } = mine
    if (!found || !home || !region || share !== mine || !isRecording()) return
    if (sameRegion(found.region, region)) {
      mine.placedFor = found.sourceSize
      return
    }
    // 화면 크기가 바뀌면 원래 자리와 겹쳐 보여도 같은 로드 판이라고 볼 수 없다.
    const isSameSize = sameSize(home.size, found.sourceSize)
    const overlap = overlapOf(found.region, home.region)
    if (overlap >= SAME_PLACE && isSameSize) mine.trial = null
    else {
      const isNear = overlap >= NEARBY
      // 읽어 보러 간 자리를 창이 덮으면 더 읽을 수 없으므로 새로 찾은 자리로 바꾼다.
      const isBlocked = mine.trial !== null && mine.isUnderWindow
      // 읽어 보는 중이면 내 테이블이 다시 보이는지만 본다. 지금 자리에서 읽히고 있으면 다른 테이블을 찾은 것이다.
      if (!isBlocked && (mine.trial || (!isNear && now() - mine.seenAt < SEARCH_AFTER_MS))) return
      // 판이 적으면 우연히 이어질 수 있어, 화면 크기도 그대로면 떨어진 자리로 옮겨 볼 까닭이 없다.
      if (isSameSize && !isNear && rounds().length < ENOUGH_ROUNDS) return
      mine.trial = { reconciler: createReconciler(mine.profile), framesLeft: TRIAL_FRAMES, clearFrames: 0, isScrolled: isSameSize }
    }
    move(mine, found.region, found.sourceSize)
  }

  const isReadable = ({ profile }: Share, { minConfidence, counts }: BoardSnapshot) => minConfidence >= MIN_CONFIDENCE && (counts !== null || !profile.parts.counts)

  /** 새 자리의 로드 판이 내 기록과 이어지면 그 자리에서 계속하고, 아니면 원래 자리로 돌아간다. */
  function tryPlace(mine: Share, trial: NonNullable<Share['trial']>, board: BoardSnapshot | null, time: number) {
    const own = rounds()
    const action = board && trial.reconciler.next(mine.fixes.apply(board, true), own, time)
    trial.framesLeft -= 1
    if (board && isReadable(mine, board)) trial.clearFrames += 1
    // 판이 적은 기록은 옆 테이블의 앞부분과 우연히 같을 수 있다.
    const isShort = own.length < ENOUGH_ROUNDS
    // 스스로 넣기에는 너무 많이 밀렸어도 내 기록 뒤로 이어지면 내 테이블이다. 거기서 화면의 판을 보여 주며 물어본다.
    const goesOn = action?.type === 'hold' && !isShort && action.candidates.some((winners) => winners.length > own.length && continues(winners, own))
    if (action?.type === 'keep' || action?.type === 'append' || goesOn) {
      mine.trial = null
      mine.isUnsure = own.length === 0 || (isShort && (isElsewhere(mine) || (action?.type === 'append' && (trial.isScrolled || action.rounds.length > 1))))
      stay(mine)
      mine.seenAt = time
      mine.reconciler.reset()
    } else if (trial.framesLeft <= 0) {
      mine.trial = null
      if (trial.clearFrames >= STABLE_FRAMES) remember(mine)
      if (mine.home) move(mine, mine.home.region, mine.home.size)
    }
  }

  /** 가려진 동안에는 판단하지 않는다. 다시 보이면 그때부터 안정된 결과를 모은다. */
  function waitCovered(mine: Share, time: number) {
    mine.stable = []
    mine.settledAt = mine.seenAt = time
    mine.reconciler.reset()
    // 앱을 보면서 화면과 같게 고쳤으면 더 확인할 것이 없다.
    if (isAnswered(mine)) {
      trust(mine)
      resume(mine)
    }
    // 읽어 보러 간 자리가 가려져 있으면 다 읽어 보고 돌아올 수 없다.
    if (mine.trial && time - mine.searchedAt >= SEARCH_EVERY_MS) void search(mine)
  }

  function follow(mine: Share, reading: ScreenReading) {
    const { status, shoe } = recorder.getSnapshot()
    if (mine.switching || reading.turn !== mine.turn || status === 'loading') return
    const time = now()
    if (time - mine.checkedAt >= PROFILE_CHECK_MS) {
      mine.checkedAt = time
      void profiles.refresh()
    }
    // 동기화가 충돌을 피해 옮긴 사본은 같은 슈다. 첫 판을 넣으며 생긴 슈도 바꾼 것이 아니다.
    if (mine.shoeId && shoe?.id !== mine.shoeId && shoe?.conflictOf !== mine.shoeId) mine.reconciler.leave()
    mine.shoeId = shoe?.id
    // 화면을 돌리면 앞 자리가 가려졌는지는 뜻이 없다. 로드 판을 다시 찾고, 그때까지 창이 가렸다는 안내는 그대로 둔다.
    const isOldPlace = reading.sourceSize !== null && !sameSize(mine.placedFor, reading.sourceSize)
    if (reading.sourceSize && !isOldPlace) mine.isUnderWindow = reading.isCovered
    const isCovered = reading.sourceSize ? mine.isUnderWindow : reading.isCovered
    if (isCovered !== session.getSnapshot().isCovered) patch({ isCovered })
    if (isCovered && !isOldPlace) return waitCovered(mine, time)
    if (mine.trial) return tryPlace(mine, mine.trial, reading.board, time)

    const board = reading.board && mine.fixes.apply(reading.board)
    if (board) {
      collect(mine, board)
      // 한 장씩 띄엄띄엄 읽히면 새 판을 기록할 수 없다. 판 수가 내 기록과 같으면 한 장만 보여도 빠진 판은 없다.
      if (isReadable(mine, board) && (mine.stable.length >= STABLE_FRAMES || board.counts?.total === rounds().length)) mine.seenAt = time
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
        if (action.isLate) resume(mine)
        return
      case 'keep':
        return settle(mine)
      case 'append': {
        if (mine.isUnsure) {
          const onScreen = [...rounds(), ...action.rounds]
          return hold(mine, { reason: 'mismatch', candidates: [onScreen.map((round) => round.winner)], diff: diffRounds(onScreen, rounds()) })
        }
        const error = append(action.rounds.map((round) => newRound(round, 'auto')))
        if (!error) {
          mine.reconciler.agree(rounds())
          return settle(mine)
        }
        // 세 장을 다시 읽은 뒤 한 번 더 해 본다.
        mine.reconciler.reset()
        if (error.reason === 'round-limit-exceeded') hold(mine, { reason: 'gap-too-large', candidates: [], diff: [] })
        return
      }
      case 'new-shoe':
        if (mine.isUnsure) return hold(mine, { reason: 'mismatch', candidates: [[]], diff: diffRounds([], rounds()) })
        mine.settledAt = time
        void startShoe(mine, stateNow() === 'hold' || action.since - mine.matchedAt > UNSEEN_MS).then((failed) => {
          if (!failed && share === mine) resume(mine)
        })
        return
      case 'hold': {
        const own = rounds()
        const isOther = action.candidates.length > 0 && !action.candidates.some((winners) => winners.length >= own.length && continues(winners, own))
        // 판이 적으면, 같은 자리에 온 옆 테이블의 판이 늘다가 내 기록과 우연히 같아질 수 있다.
        if (isOther && own.length < ENOUGH_ROUNDS) {
          remember(mine)
          mine.isUnsure = true
        }
        return hold(mine, action)
      }
    }
  }

  /** 화면의 판을 기록에 옮길 모양으로 바꾼다. 사용자가 고친 칸의 판은 확인됨으로 둔다. */
  function importRounds(mine: Share, winners: readonly Winner[]): Round[] {
    const places = roundCells(winners, mine.profile.columns)
    return screenRounds(winners, mine.shown, mine.profile.columns).map((seen, index) => {
      const place = places[index]
      return newRound(seen, place && mine.fixes.has(place) ? 'confirmed' : 'auto')
    })
  }

  /** 내 기록을 화면의 순서로 고친다. 화면으로 알 수 없는 페어는 내 값을 남긴다. */
  function correctRounds(mine: Share, winners: readonly Winner[]): Round[] {
    const own = rounds()
    const { columns, pairMarks } = mine.profile
    const places = roundCells(winners, columns)
    const keyOf = (place: { col: number; row: number }) => `${place.col}:${place.row}`
    const shared = new Set(places.flatMap((place, index) => (place && winners[index] === 'tie' ? [keyOf(place)] : [])))
    // 가운데 판이 빠졌거나 더 있으면 그 뒤의 판이 밀려서, 같은 차례여도 서로 다른 판이다.
    const isShifted = winners.length !== own.length && !continues(winners, own)
    const isKnown = (index: number) => {
      const place = places[index]
      return pairMarks !== null && winners[index] !== 'tie' && place != null && !shared.has(keyOf(place))
    }
    const onScreen = screenRounds(winners, mine.shown, columns)
    const matched = isShifted ? matchRounds(onScreen, own, isKnown) : own
    return onScreen.map((seen, index) => {
      const round = matched[index]
      if (!round) return newRound(seen, 'confirmed')
      const isSameWinner = round.winner === seen.winner
      // 승패가 같은 판에 내가 넣은 페어는 지킨다. 밀린 기록은 어느 판의 페어인지 믿을 수 없어 화면을 따른다.
      const hasPairs = isKnown(index) && (isShifted || !isSameWinner)
      if (isSameWinner && (!hasPairs || samePairs(round, seen))) return round
      const next: Round = {
        ...round,
        winner: seen.winner,
        ...(hasPairs && { playerPair: seen.playerPair, bankerPair: seen.bankerPair }),
        source: 'confirmed',
      }
      // 기록 고치기와 같은 규칙: 승패가 바뀌었거나 첫 두 장이 다른데 페어라면 틀린 카드다.
      const [p1, b1, p2, b2] = next.cards ?? []
      if (!isSameWinner || (next.playerPair && p1 !== p2) || (next.bankerPair && b1 !== b2)) delete next.cards
      return next
    })
  }

  const append = (added: Round[]) => (added.length > 0 ? recorder.dispatch({ type: 'append', rounds: added }) : null)
  /** 화면의 순서와 기록 가운데 하나가 다른 하나의 앞부분이다. */
  const continues = (winners: readonly Winner[], own: readonly Round[]) =>
    winners.slice(0, own.length).every((winner, index) => winner === own[index]?.winner)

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
            if (reading.sourceSize) mine.size = reading.sourceSize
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
        placedFor: null,
        byHand: null,
        turn: 0,
        fixes: createCellFixes(),
        isUntried: false,
        blackFrames: 0,
        raw: null,
        stable: [],
        shown: [],
        reconciler: createReconciler(profile),
        shoeId: undefined,
        home: null,
        trial: null,
        others: [],
        isUnsure: false,
        matched: [],
        asked: [],
        settledAt: time,
        seenAt: time,
        matchedAt: time,
        searchedAt: 0,
        searchedFor: null,
        isSearching: false,
        isUnderWindow: false,
        checkedAt: time,
        kept: false,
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
      const { isBlack, isCovered } = session.getSnapshot()
      session.set({ ...IDLE, state: 'calibrating', profileId, preview: share.reader.preview, sourceSize: share.size ?? undefined, isBlack, isCovered })
      read(share)
    },

    setRegion(region) {
      if (!share || stateNow() !== 'calibrating') return
      share.fixes.clear()
      share.byHand = region
      move(share, region)
    },

    locate: async () => (share && stateNow() === 'calibrating' ? find(share) : false),

    confirmRegion,

    adjustRegion() {
      if (!share || stateNow() === 'calibrating') return
      // 다른 테이블일 수도 있는 자리를 읽어 보던 중이면 원래 자리로 돌아간다.
      if (share.trial && share.home) {
        share.region = share.home.region
        share.placedFor = share.home.size
      }
      share.trial = null
      session.set({
        ...IDLE,
        state: 'calibrating',
        isCovered: session.getSnapshot().isCovered,
        profileId: share.profile.id,
        preview: share.reader.preview,
        sourceSize: share.size ?? undefined,
        ...placeOf(share),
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
      if (mode === 'new-shoe') {
        const failed = await startShoe(mine)
        if (failed) return failed
      }
      const own = rounds()
      // 결과를 보는 사이에 기록이 바뀌었으면 판 수만 보고 이어 붙이지 않는다.
      if (mode !== 'replace' && !continues(winners, own)) return { reason: 'ended' }
      const error = mode === 'replace' ? recorder.dispatch({ type: 'replaceAll', rounds: imported }) : append(imported.slice(own.length))
      if (error) return error
      startTracking(mine, winners.length)
      return null
    },

    async resolveHold(choice) {
      const mine = share
      if (!mine || stateNow() !== 'hold') return { reason: 'ended' }
      if (!device.getSnapshot().isWriter) return { reason: 'not-writer' }
      if (mine.switching || recorder.getSnapshot().status === 'loading') return { reason: 'loading' }
      if (choice.type === 'new-shoe') {
        const own = rounds()
        const { reconciler, matched } = mine
        const orders = choice.winners.length > 0 ? [choice.winners] : session.getSnapshot().candidates
        const goesOn = (winners: readonly Winner[], before: readonly Round[]) => winners.length >= before.length && continues(winners, before)
        // 내 기록을 그대로 잇는 순서가 있거나 순서를 정하지 못했으면 화면에는 앞 슈가 남아 있을 수 있다. 앞 슈의 판을 새 슈로 옮기지 않고 화면이 바뀔 때까지 기다린다.
        const isStale = orders.length === 0 || orders.some((winners) => winners.length === 0 || goesOn(winners, own) || (matched.length > 0 && goesOn(winners, matched)))
        const imported = isStale ? [] : importRounds(mine, choice.winners)
        const failed = await startShoe(mine)
        if (failed) return failed
        if (isStale) {
          mine.reconciler = reconciler
          reconciler.leave()
        }
        const error = append(imported)
        if (error) return error
      }
      if (choice.type === 'use-screen') {
        const error = recorder.dispatch({ type: 'replaceAll', rounds: correctRounds(mine, choice.winners) })
        if (error) return error
      }
      if (choice.type !== 'keep-mine') {
        mine.reconciler.agree(rounds())
        mine.others = []
        mine.isUnsure = false
      }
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
