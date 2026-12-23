// 기기와 서버를 맞춘다. 언제 보내고 받을지만 정하고, 반영하는 규칙은 storage/syncStore.ts에 있다.
import type { SyncStatus } from '@scoreboard/core'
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

export interface SyncEngine extends SyncService {
  account: Readable<AccountState>
  /** 저장된 로그인 상태를 읽으면 이행한다. */
  ready: Promise<void>
  /** 서버가 로그인을 확인한 뒤 부른다. */
  signIn(email: string): Promise<void>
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

async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const accountOf = (record: SyncRecord | null): AccountState =>
  record && record.email !== null ? { status: record.expired ? 'expired' : 'signed-in', email: record.email } : { status: 'signed-out' }

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { api, store, locks, lockName, canAutoSync, now, schedule } = options
  const status = createValue<SyncStatus>({ state: 'off', pendingCount: 0 })
  const account = createValue<AccountState>({ status: 'signed-out' })
  let failures = 0
  let failed = false
  let running: Promise<void> | null = null
  let again = false
  let cancel: (() => void) | null = null
  let disposed = false

  function plan(ms: number) {
    cancel?.()
    cancel = schedule(() => {
      cancel = null
      if (canAutoSync()) void syncNow()
      else plan(POLL_MS)
    }, ms)
  }

  /** 저장된 값에서 상태를 다시 만든다. 다른 탭이 로그인하거나 맞춘 것도 여기서 드러난다. */
  async function refresh(): Promise<void> {
    const [record, pending] = await Promise.all([store.readRecord(), store.pendingIds()])
    const nextAccount = accountOf(record)
    const current = account.getSnapshot()
    if (JSON.stringify(nextAccount) !== JSON.stringify(current)) account.set(nextAccount)
    const signedIn = nextAccount.status === 'signed-in'
    const next: SyncStatus = { state: !signedIn ? 'off' : running ? 'syncing' : failed ? 'failed' : 'idle', pendingCount: pending.length }
    if (typeof record?.lastSyncedAt === 'number') next.lastSyncedAt = record.lastSyncedAt
    if (JSON.stringify(next) !== JSON.stringify(status.getSnapshot())) status.set(next)
  }

  async function pull(): Promise<void> {
    let stored = (await store.readRecord())?.cursor ?? null
    const since = Number(stored?.split('_')[0] ?? 0) - OVERLAP_MS
    let from = since > 0 ? String(since) : null
    for (;;) {
      const page = await api.listShoes(from)
      if (!(await store.applyRemote(page.shoes, page.nextCursor, stored))) {
        // 받는 동안 기기 기록을 지웠다. 앞쪽 슈가 빠지지 않게 처음부터 다시 받는다.
        again = true
        return
      }
      if (!page.hasMore || page.nextCursor === null || page.nextCursor === from) return
      from = page.nextCursor
      stored = page.nextCursor
    }
  }

  /** 서버가 더 새것을 갖고 있어 거절한 슈를 돌려준다. */
  async function push(): Promise<string[]> {
    const conflicts: string[] = []
    let rejected: ApiError | null = null
    for (const id of await store.pendingIds()) {
      const item = await store.preparePush(id)
      if (!item) continue
      try {
        if (item.op === 'put') await store.finishPut(item.shoe, (await api.putShoe(item.shoe)).revision)
        else {
          await api.deleteShoe(item.id, item.revision)
          await store.finishDelete(item.id)
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error
        if (error.status === 409) conflicts.push(id)
        // 이 슈만의 문제다. 나머지는 올리고 실패로 알린다.
        else if (error.status === 400 || error.status === 413) rejected = error
        else throw error
      }
    }
    if (rejected) throw rejected
    return conflicts
  }

  async function run(): Promise<void> {
    await pull()
    // 거절된 것은 받아서 사본으로 나눈 뒤 다시 보낸다.
    if ((await push()).length > 0) {
      await pull()
      const stuck = await push()
      if (stuck.length > 0) {
        // 받아도 풀리지 않으면 서버에 원래 슈가 없는 것이다. 새 슈로 올린다.
        for (const id of stuck) await store.detach(id)
        await push()
      }
    }
    await store.writeRecord({ lastSyncedAt: now() })
  }

  /** 여러 탭이 동시에 보내면 자기 자신과 충돌한다. 다른 탭이 맞추는 중이면 맡긴다. */
  async function exclusive(job: () => Promise<void>): Promise<void> {
    if (!locks) return job()
    await locks.request(lockName, { ifAvailable: true }, (lock) => (lock ? job() : undefined))
  }

  async function attempt(): Promise<void> {
    let wait = POLL_MS
    try {
      await exclusive(run)
      failed = false
      failures = 0
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await store.writeRecord({ expired: true })
        return
      }
      failed = true
      wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? POLL_MS
      failures += 1
      if (error instanceof ApiError && error.retryAfterMs !== undefined) wait = Math.max(wait, error.retryAfterMs)
    }
    if (!disposed) plan(wait)
  }

  function syncNow(): Promise<void> {
    if (disposed || account.getSnapshot().status !== 'signed-in') return Promise.resolve()
    if (running) {
      again = true
      return running
    }
    cancel?.()
    cancel = null
    running = (async () => {
      await refresh()
      do {
        again = false
        await attempt()
      } while (again && !failed && !disposed)
    })()
      .catch(() => {
        failed = true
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
    const { state, pendingCount } = status.getSnapshot()
    if (!disposed && state === 'idle' && pendingCount > 0) plan(CHANGE_DELAY_MS)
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
    syncNow,
    async signIn(email) {
      const normalized = email.trim().toLowerCase()
      const owner = await hashOf(normalized)
      await changeAccount(() => store.setOwner(owner, normalized))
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
