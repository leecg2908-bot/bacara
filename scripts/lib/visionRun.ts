// 녹화 영상으로 인식 과정 전체를 돌려 정답과 비교한다. 화면 내용은 저장하지 않고 판 결과와 횟수만 다룬다.
import { availableParallelism } from 'node:os'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { buildAskRoad, buildBigRoad, buildRoads } from '@scoreboard/core'
import type { Round, Winner } from '@scoreboard/core'
import type { BoardSnapshot, FrameImage, ScreenProfile } from '@scoreboard/vision'
import { firstCandidates } from '../../packages/vision/src/crossCheck.ts'
import { cropPanel } from '../../packages/vision/src/panel.ts'
import { SCREEN_PROFILES } from '../../packages/vision/src/profiles/index.ts'
import { readBoard } from '../../packages/vision/src/readBoard.ts'
import { MIN_CONFIDENCE, createReconciler, screenRounds } from '../../packages/vision/src/reconcile.ts'
import { eachFrame } from './videoFrames.ts'
import type { PixelArea } from './videoFrames.ts'

export interface Truth {
  profileId: string
  /** calibration: 색과 위치 기준을 맞춘 영상. check: 기준을 맞출 때 쓰지 않은 확인용 영상 */
  purpose: 'calibration' | 'check'
  video: { file: string; width: number; height: number; durationSeconds: number }
  panel: PixelArea
  rounds: Array<{ index: number; winner: Winner; playerPair: boolean | null; bankerPair: boolean | null; resultAt: number | null; verified: boolean }>
}

export const VARIANTS = ['원본', '0.7배 크기', '1.6배 크기', '화질 저하', '밝기 85%', '알림 겹침'] as const
export type Variant = (typeof VARIANTS)[number]

const FPS = 2
const FULL = { x: 0, y: 0, width: 1, height: 1 }

export function change(image: FrameImage, variant: Variant, at: number): FrameImage {
  const resize = (from: FrameImage, scale: number) =>
    cropPanel(from, FULL, { width: Math.round(from.width * scale), height: Math.round(from.height * scale) })
  const recolor = (from: FrameImage, level: (value: number, index: number) => number): FrameImage => ({
    ...from,
    data: from.data.map((value, index) => (index % 4 === 3 ? 255 : level(value, index))),
  })
  switch (variant) {
    case '원본':
      return image
    case '0.7배 크기':
      return resize(image, 0.7)
    case '1.6배 크기':
      return resize(image, 1.6)
    case '화질 저하':
      // 흐리게 만든 뒤 장면마다 다른 잡음을 넣는다.
      return recolor(resize(resize(image, 0.65), 1 / 0.65), (value, index) => value + (((index * 7919 + Math.floor(at * FPS) * 104_729) % 25) - 12))
    case '밝기 85%':
      return recolor(image, (value) => value * 0.85)
    case '알림 겹침': {
      if (at % 60 >= 6) return image
      const { width, height } = image
      return recolor(image, (value, index) => {
        const x = Math.floor(index / 4) % width
        const y = Math.floor(index / 4 / width)
        return x > width * 0.1 && x < width * 0.9 && y < height * 0.4 ? 236 : value
      })
    }
  }
}

interface Reading {
  at: number
  board: BoardSnapshot
}

const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole)
const sameCells = (a: ReadonlyArray<{ col: number; row: number; mark: string }>, b: ReadonlyArray<{ col: number; row: number; mark: string }>) => {
  const marks = new Map(b.map((cell) => [`${cell.col}:${cell.row}`, cell.mark]))
  return a.length === b.length && a.every((cell) => marks.get(`${cell.col}:${cell.row}`) === cell.mark)
}

/** 장면마다 읽은 값을 정답과 비교한다. 정답의 몇 판째 화면인지는 집계 숫자로 찾는다. */
function perFrame(readings: readonly Reading[], truth: Truth) {
  const rounds = truth.rounds.map((round) => ({ id: String(round.index), winner: round.winner, playerPair: false, bankerPair: false }))
  const usable = readings.filter(({ board }) => board.counts && board.minConfidence >= MIN_CONFIDENCE)
  let counts = 0
  let main = 0
  let derived = 0
  let ask = 0
  for (const { board } of usable) {
    const seen = board.counts
    if (!seen) continue
    const answer = rounds.slice(0, seen.total)
    const count = (winner: Winner) => answer.filter((round) => round.winner === winner).length
    if (answer.length === seen.total && count('banker') === seen.banker && count('player') === seen.player) counts += 1
    const roads = buildRoads(answer)
    const mark = (winner: Winner, tie: boolean) => `${winner}${tie}`
    if (sameCells(buildBigRoad(answer).map((c) => ({ ...c, mark: mark(c.value, c.tieCount > 0) })), board.cells.map((c) => ({ ...c, mark: mark(c.winner, c.tieMark) })))) main += 1
    if ((['eye', 'small', 'cockroach'] as const).every((name) => sameCells(roads[name].map((c) => ({ ...c, mark: c.value })), (board.derived?.[name] ?? []).map((c) => ({ ...c, mark: c.color }))))) derived += 1
    const { banker, player } = buildAskRoad(answer)
    const flat = (result: unknown) => JSON.stringify(result, ['banker', 'player', 'eye', 'small', 'cockroach'])
    if (flat({ banker, player }) === flat(board.askRoad)) ask += 1
  }
  return {
    frames: readings.length,
    usable: share(usable.length, readings.length),
    counts: share(counts, usable.length),
    main: share(main, usable.length),
    derived: share(derived, usable.length),
    askRoad: share(ask, usable.length),
  }
}

/** 앱과 같은 순서로 처음부터 끝까지 기록한다. 확인 요청이 나오면 멈추지 않고 정답으로 바로잡은 뒤 계속한다. */
export function record(readings: readonly Reading[], truth: Pick<Truth, 'rounds'>, profile: ScreenProfile) {
  const reconciler = createReconciler(profile)
  let ledger: Round[] = []
  let connected = -1
  let connectedAt = 0
  let recent: string[] = []
  const holds: Array<{ at: number; reason: string }> = []
  const appended: Array<{ at: number; rounds: Round[]; from: number }> = []
  const toRound = (round: Pick<Round, 'winner' | 'playerPair' | 'bankerPair'>, index: number, source: Round['source']): Round => ({ ...round, id: String(index), source, recordedAt: 0 })

  for (const { at, board } of readings) {
    if (connected < 0) {
      // 처음 연결은 사용자가 결과를 보고 확인한다. 같은 순서 하나가 세 장 이어지면 확인한 것으로 본다.
      const first = board.minConfidence >= MIN_CONFIDENCE ? firstCandidates(board, profile) : null
      const only = first?.ok && first.candidates.length === 1 ? first.candidates[0] : undefined
      recent = only && only.length > 0 ? [...recent, only.join()].slice(-3) : []
      if (!only || recent.length < 3 || new Set(recent).size > 1) continue
      ledger = screenRounds(only, [board], profile.columns).map((round, index) => toRound(round, index, 'confirmed'))
      connected = ledger.length
      connectedAt = at
      continue
    }
    const action = reconciler.next(board, ledger, at * 1000)
    if (action.type === 'append') {
      const rounds = action.rounds.map((round, index) => toRound(round, ledger.length + index, 'auto'))
      appended.push({ at, rounds, from: ledger.length })
      ledger = [...ledger, ...rounds]
    } else if (action.type === 'hold' || action.type === 'new-shoe') {
      holds.push({ at, reason: action.type === 'hold' ? action.reason : 'new-shoe' })
      const total = board.counts?.total ?? ledger.length
      ledger = truth.rounds.slice(0, total).map((round, index) =>
        toRound({ winner: round.winner, playerPair: round.playerPair ?? false, bankerPair: round.bankerPair ?? false }, index, 'confirmed'))
      reconciler.reset()
    }
  }
  // 적는 순간의 값으로 따진다. 뒤에 확인 요청에서 바로잡혀도, 나오지 않은 판을 더 적어도 틀린 판이다.
  const automatic = appended
    .flatMap(({ from, rounds }) => rounds.map((mine, index) => ({ index: from + index + 1, mine, answer: truth.rounds[from + index] })))
    .filter(({ answer }) => !answer || answer.verified)
  const wrong = automatic.filter(({ mine, answer }) => mine.winner !== answer?.winner)
  const pairs = automatic.flatMap(({ index, mine, answer }) => (answer && answer.playerPair !== null ? [{ index, mine, answer }] : []))
  const wrongPairs = pairs.filter(({ mine, answer }) => mine.playerPair !== answer.playerPair || mine.bankerPair !== answer.bankerPair)
  const delays = appended
    .flatMap(({ at, from, rounds }) => {
      const resultAt = truth.rounds[from + rounds.length - 1]?.resultAt
      return resultAt == null ? [] : [at - resultAt]
    })
    .sort((a, b) => a - b)
  return {
    connected: Math.max(0, connected),
    connectedAt,
    automatic: automatic.length,
    wrong: wrong.map((round) => round.index),
    wrongPairs: wrongPairs.map((round) => round.index),
    pairs: pairs.filter(({ answer }) => answer.playerPair || answer.bankerPair).length,
    missing: truth.rounds.length - ledger.length,
    holds,
    holdRate: share(holds.length, truth.rounds.length - Math.max(0, connected)),
    delay: { middle: delays[Math.floor(delays.length / 2)] ?? 0, longest: delays.at(-1) ?? 0 },
  }
}

export interface VariantReport {
  variant: Variant
  frame: ReturnType<typeof perFrame>
  record: ReturnType<typeof record>
}

interface Job {
  video: string
  truth: Truth
  variants: readonly Variant[]
  start: number
  seconds: number
}

const profileOf = (truth: Truth): ScreenProfile => {
  const profile = SCREEN_PROFILES.find((candidate) => candidate.id === truth.profileId)
  if (!profile) throw new Error(`화면 프로필 ${truth.profileId}이 없습니다.`)
  return profile
}

export async function runVision(video: string, truth: Truth, variants: readonly Variant[] = VARIANTS): Promise<VariantReport[]> {
  // 컴퓨터를 느리게 만들지 않도록 코어의 절반만 쓴다.
  const parts = Math.min(6, Math.max(1, Math.floor(availableParallelism() / 2)))
  const seconds = Math.ceil(truth.video.durationSeconds / parts)
  const results = await Promise.all(
    Array.from({ length: parts }, (_, part) => {
      const job: Job = { video, truth, variants, start: part * seconds, seconds }
      return new Promise<Reading[][]>((done, fail) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: job })
        worker.once('message', done)
        worker.once('error', fail)
      })
    }),
  )
  const profile = profileOf(truth)
  return variants.map((variant, index) => {
    const readings = results.flatMap((part) => part[index] ?? [])
    return { variant, frame: perFrame(readings, truth), record: record(readings, truth, profile) }
  })
}

if (!isMainThread && parentPort && workerData) {
  const { video, truth, variants, start, seconds } = workerData as Job
  const profile = profileOf(truth)
  const readings: Reading[][] = variants.map(() => [])
  await eachFrame(video, { crop: truth.panel, start, seconds, fps: FPS }, (image, at) => {
    variants.forEach((variant, index) => readings[index]?.push({ at, board: readBoard(change(image, variant, at), FULL, profile) }))
  })
  parentPort.postMessage(readings)
}
