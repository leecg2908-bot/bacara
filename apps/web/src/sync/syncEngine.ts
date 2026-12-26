// 기기와 서버를 맞춘다. 언제 보내고 받을지만 정하고, 반영하는 규칙은 storage/syncStore.ts에 있다.
import { isFutureVersion, SYNC_FORMAT } from '@scoreboard/core'
import type { Account, SyncStatus } from '@scoreboard/core'
import type { LockManagerLike } from '../state/writerLock.ts'
import type { AccountState, Readable, SyncService } from '../state/types.ts'
import { createValue } from '../state/value.ts'
import type { SyncRecord } from '../storage/shoeStore.ts'
import type { SyncStore } from '../storage/syncStore.ts'
import { ApiError } from './apiClient.ts'
import type { SyncApi } from './apiClient.ts'

/** 동시에 처리된 요청이 늦게 저장될 수 있어 이만큼 앞에서 다시 받는다 (DB 설계 5장). */
const OVERLAP_MS = 5000
const CHANGE_DELAY_MS = 2000
const POLL_MS = 60_000
const RETRY_MS = [5_000, 30_000, 120_000, 600_000]
/** 서버의 저장 한도는 1분마다 새로 센다. 이보다 오래 기다리라는 것은 다른 문제다. */
const PACE_MS = 60_000

export interface SyncEngine extends SyncService {
  account: Readable<AccountState>
  /** 저장된 로그인 상태를 읽으면 이행한다. */
  ready: Promise<void>
  /** 기기에 저장할 수 없으면 거절한다. */
  checkStorage(): Promise<void>
  /** 서버가 로그인을 확인한 뒤 부른다. */
  signIn(account: Pick<Account, 'id' | 'email'>): Promise<void>
  /** 기기 기록은 그대로 둔다. */
  signOut(): Promise<void>
  /** 서버가 로그인이 끝났다고 알렸을 때 */
  expire(): Promise<void>
  /** 서버 계정을 지운 뒤 부른다. */
  forget(): Promise<void>
  /** 창이 보이거나 인터넷이 연결됐을 때처럼 바로 맞출 때 */
  wake(): void
  dispose(): void
}

export interface SyncEngineOptions {
  api: SyncApi
  store: SyncStore
  locks: LockManagerLike | undefined
  lockName: string
  /** 인터넷이 끊겼거나 보이지 않는 탭에서 헛되이 맞추지 않게 한다. */
  canAutoSync: () => boolean
  now: () => number
  schedule: (callback: () => void, ms: number) => () => void
}

const accountOf = (record: SyncRecord | null): AccountState =>
  record && record.email !== null ? { status: record.expired ? 'expired' : 'signed-in', email: record.email } : { status: 'signed-out' }

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { api, store, locks, lockName, canAutoSync, now, schedule } = options
  const status = createValue<SyncStatus>({ state: 'off', pendingCount: 0 })
  const account = createValue<AccountState>({ status: 'signed-out' })
  let failures = 0
  let failed = false
  /** 서버의 분당 한도까지 올리고 다음 차례를 기다린다. 실패가 아니라 아직 올리는 중이다. */
  let isPaced = false
  /** 지금 보낼 수 있는 것이 있다. 되돌리기를 기다리는 슈만 남았으면 정해질 때까지 맞춰도 소용없다. */
  let canPush = false
  let running: Promise<void> | null = null
  let again = false
  let cancel: (() => void) | null = null
  let disposed = false

  function plan(ms: number) {
    cancel?.()
    cancel = schedule(() => {
      cancel = null
      if (!canAutoSync()) return plan(POLL_MS)
      isPaced = false
      void syncNow()
    }, ms)
  }

  /** 저장된 값에서 상태를 다시 만든다. 다른 탭이 로그인하거나 맞춘 것도 여기서 드러난다. */
  async function refresh(): Promise<void> {
    const [record, pending, isReady] = await Promise.all([store.readRecord(), store.pendingIds(), store.canPush()])
    canPush = isReady
    const nextAccount = accountOf(record)
    const current = account.getSnapshot()
    if (JSON.stringify(nextAccount) !== JSON.stringify(current)) account.set(nextAccount)
    const signedIn = nextAccount.status === 'signed-in'
    const next: SyncStatus = { state: !signedIn ? 'off' : running || isPaced ? 'syncing' : failed ? 'failed' : 'idle', pendingCount: pending.length }
    if (typeof record?.lastSyncedAt === 'number') next.lastSyncedAt = record.lastSyncedAt
    if (JSON.stringify(next) !== JSON.stringify(status.getSnapshot())) status.set(next)
  }

  async function pull(): Promise<void> {
    const record = await store.readRecord()
    let stored = record?.cursor ?? null
    // 지난번에 읽지 못하고 건너뛴(더 새 형식) 슈가 있었는데 이제 그 버전을 알거나 그때와 아는 형식이 다르면, 그 슈가 내려오게 처음부터 다시 받는다.
    const { unsupportedVersion, skippedFormat } = record ?? {}
    if ((unsupportedVersion !== undefined && !isFutureVersion(unsupportedVersion)) || (skippedFormat !== undefined && skippedFormat !== SYNC_FORMAT)) {
      await store.writeRecord({ cursor: null, unsupportedVersion: undefined, skippedFormat: undefined })
      stored = null
    }
    const since = Number(stored?.split('_')[0] ?? 0) - OVERLAP_MS
    let from = since > 0 ? String(since) : null
    let isHeld = false
    for (;;) {
      const page = await api.listShoes(from)
      const result = await store.applyRemote(page.shoes, isHeld ? null : page.nextCursor, stored)
      if (result === 'cleared') {
        // 받는 동안 기기 기록을 지웠다. 앞쪽 슈가 빠지지 않게 처음부터 다시 받는다.
        again = true
        return
      }
      if (result === 'held') isHeld = true
      if (!page.hasMore || page.nextCursor === null || page.nextCursor === from) return
      from = page.nextCursor
      if (!isHeld) stored = page.nextCursor
    }
  }

  /** 서버가 더 새것을 갖고 있어 거절한 슈와, 받지 않은 슈가 있으면 그 까닭을 돌려준다. */
  async function push(only?: readonly string[]): Promise<{ conflicts: string[]; resolved: boolean; rejected: ApiError | null }> {
    const conflicts: string[] = []
    let resolved = false
    let rejected: ApiError | null = null
    let limitReached = false
    for (const id of only ?? (await store.pendingIds())) {
      const item = await store.preparePush(id)
      if (!item) continue
      // 저장 한도에 닿았으면 새 슈는 더 보내지 않고, 이미 서버에 있는 슈의 수정과 삭제만 마저 올린다.
      if (limitReached && item.op === 'put' && item.shoe.revision === 0) continue
      try {
        if (item.op === 'put') await store.finishPut(item.shoe, (await api.putShoe(item.shoe)).revision)
        else {
          await api.deleteShoe(item.id, item.revision)
          await store.finishDelete(item.id)
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error
        if (error.status === 409) {
          if (item.op === 'put') await store.refusePut(id)
          if (error.conflictShoe !== undefined && (await store.resolveConflict(id, error.conflictShoe))) resolved = true
          else conflicts.push(id)
        }
        // 이 슈만의 문제다. 나머지를 모두 맞춘 뒤 실패로 알린다.
        else if (error.status === 400 || error.status === 413 || error.code === 'SHOE_LIMIT') {
          if (error.code === 'SHOE_LIMIT') limitReached = true
          rejected = error
        } else throw error
      }
    }
    return { conflicts, resolved, rejected }
  }

  async function run(): Promise<void> {
    await store.purgeExpired()
    await pull()
    let sent = await push()
    let rejected = sent.rejected
    // 서버가 409 응답에 현재 슈를 담아 주면 바로 풀어 다시 보내고, 없거나 그것으로 풀 수 없으면 받아서 푼다.
    if (sent.resolved || sent.conflicts.length > 0) {
      if (sent.conflicts.length > 0) await pull()
      sent = await push(sent.resolved ? undefined : sent.conflicts)
      rejected ??= sent.rejected
      if (sent.conflicts.length > 0) {
        // 받아도 풀리지 않으면 서버에 원래 슈가 없는 것이다. 새 슈로 올린다.
        for (const id of sent.conflicts) await store.detach(id)
        sent = await push()
        rejected ??= sent.rejected
      }
    }
    if (rejected) throw rejected
    await store.writeRecord({ lastSyncedAt: now() })
  }

  /** 실패가 이어질수록 오래 기다린다. */
  function nextRetry(): number {
    const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? POLL_MS
    failures += 1
    return wait
  }

  /** 여러 탭이 동시에 보내면 자기 자신과 충돌한다. 다른 탭이 맞추는 중이면 맡긴다. */
  async function exclusive(job: () => Promise<void>): Promise<boolean> {
    if (!locks) {
      await job()
      return true
    }
    let ran = false
    await locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock) return
      ran = true
      await job()
    })
    return ran
  }

  async function attempt(): Promise<void> {
    let wait = POLL_MS
    try {
      if (await exclusive(run)) {
        failed = false
        failures = 0
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await store.writeRecord({ expired: true })
        return
      }
      const retryAfterMs = error instanceof ApiError ? error.retryAfterMs : undefined
      isPaced = error instanceof ApiError && error.status === 429 && retryAfterMs !== undefined && retryAfterMs <= PACE_MS
      failed = !isPaced
      if (isPaced) failures = 0
      wait = isPaced ? 0 : nextRetry()
      if (retryAfterMs !== undefined) wait = Math.max(wait, retryAfterMs)
    }
    if (!disposed) plan(wait)
  }

  function syncNow(): Promise<void> {
    if (disposed || isPaced || account.getSnapshot().status !== 'signed-in') return Promise.resolve()
    if (running) {
      again = true
      return running
    }
    cancel?.()
    cancel = null
    running = (async () => {
      do {
        again = false
        await refresh()
        // 앱을 연 채로 사이트 데이터가 지워졌거나 다른 탭에서 로그아웃했다. 쿠키가 남아 있어도 맞추지 않는다.
        if (account.getSnapshot().status !== 'signed-in') return
        await attempt()
      } while (again && !failed && !isPaced && !disposed)
    })()
      .catch(() => {
        // 기기의 저장소를 읽지 못했다.
        failed = true
        if (!disposed) plan(nextRetry())
      })
      .finally(() => {
        running = null
        return refresh()
          .then(planPending)
          .catch(() => {})
      })
    void refresh().catch(() => {})
    return running
  }

  /** 실패한 뒤에는 정해진 재시도를 기다린다. */
  function planPending() {
    if (!disposed && canPush && status.getSnapshot().state === 'idle') plan(CHANGE_DELAY_MS)
  }

  const unsubscribe = store.subscribe(() => {
    void refresh()
      .then(planPending)
      .catch(() => {})
  })

  /** 진행 중인 동기화가 바뀐 계정으로 이어지지 않게 끝난 뒤에 바꾼다. */
  async function changeAccount(job: () => Promise<void>) {
    cancel?.()
    cancel = null
    again = false
    await running
    // 다른 탭이 옛 계정으로 맞추는 중이면 끝날 때까지 기다린다.
    if (locks) await locks.request(lockName, {}, job)
    else await job()
    failed = false
    failures = 0
    isPaced = false
    await refresh()
  }

  const ready = refresh()
    .then(() => {
      if (status.getSnapshot().state !== 'off') plan(0)
    })
    .catch(() => {})

  return {
    getSnapshot: status.getSnapshot,
    subscribe: status.subscribe,
    account,
    ready,
    checkStorage: async () => void (await store.readRecord()),
    syncNow,
    async signIn({ id, email }) {
      await changeAccount(() => store.setOwner(id, email))
      plan(0)
    },
    signOut: () => changeAccount(() => store.writeRecord({ email: null, expired: false })),
    expire: () => changeAccount(() => store.writeRecord({ expired: true })),
    forget: () => changeAccount(() => store.forget()),
    wake() {
      if (canAutoSync()) void syncNow()
    },
    dispose() {
      disposed = true
      cancel?.()
      unsubscribe()
    },
  }
}
