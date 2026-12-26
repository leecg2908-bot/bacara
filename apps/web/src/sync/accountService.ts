// 로그인, 로그아웃, 계정 삭제. 서버가 확인한 뒤에만 기기의 상태를 바꾼다.
import type { AccountService, Readable } from '../state/types.ts'
import { ApiError } from './apiClient.ts'
import type { AccountApi } from './apiClient.ts'
import type { SyncEngine } from './syncEngine.ts'

const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401

const REMOVED_KEY = 'baccarat-scoreboard:account-removed'

function createRemovedMark(): Readable<boolean> & { set(next: boolean): void } {
  const listeners = new Set<() => void>()
  /** 저장을 막은 브라우저에서는 이 탭을 떠나지 않는 동안만 이어진다. */
  let unsaved = false
  return {
    getSnapshot() {
      try {
        return unsaved || localStorage.getItem(REMOVED_KEY) !== null
      } catch {
        return unsaved
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      // 다른 탭에서 같은 이메일로 새로 로그인하면 계정 상태로는 드러나지 않는다.
      window.addEventListener('storage', listener)
      return () => {
        listeners.delete(listener)
        window.removeEventListener('storage', listener)
      }
    },
    set(next) {
      unsaved = false
      try {
        if (next) localStorage.setItem(REMOVED_KEY, '1')
        else localStorage.removeItem(REMOVED_KEY)
      } catch {
        unsaved = next
      }
      for (const listener of [...listeners]) listener()
    },
  }
}

/** 서버 계정은 지웠지만 이 기기의 정리를 마치지 못했다. 새로고침한 뒤의 401을 로그인 만료로 알리지 않게 남겨 둔다. */
export const removedMark = createRemovedMark()

export function createAccountService(api: AccountApi, engine: SyncEngine): AccountService {
  return {
    getSnapshot: engine.account.getSnapshot,
    subscribe: engine.account.subscribe,

    async refresh() {
      try {
        // 이용 권한(plan)은 아직 화면에 쓰지 않는다. 세션이 살아 있는지만 확인한다.
        await api.me()
      } catch (error) {
        if (isSignedOut(error)) await engine.expire()
      }
    },

    async requestCode(email) {
      // 로그인 상태를 저장할 수 없으면 코드를 맞게 넣어도 로그인되지 않는다.
      await engine.checkStorage()
      return api.requestCode(email)
    },

    async verify(email, code) {
      const account = await api.verify(email, code)
      removedMark.set(false)
      await engine.signIn(account)
    },

    async logout(everywhere) {
      try {
        await api.logout(everywhere)
      } catch (error) {
        if (isSignedOut(error) && everywhere) await engine.expire()
        // 이 기기만이면 서버에서 이미 끝난 세션도 로그아웃된 것과 같다. 다른 기기는 아직 로그인되어 있을 수 있다.
        if (!isSignedOut(error) || everywhere) throw error
      }
      await engine.signOut()
    },

    async remove() {
      // 서버에서 이미 지웠으면 기기의 정리만 이어서 한다.
      if (!removedMark.getSnapshot()) {
        try {
          await api.deleteAccount()
        } catch (error) {
          if (isSignedOut(error)) await engine.expire()
          throw error
        }
        removedMark.set(true)
      }
      await engine.forget()
      removedMark.set(false)
    },
  }
}
