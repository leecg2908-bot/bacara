// 로그인, 로그아웃, 계정 삭제. 서버가 확인한 뒤에만 기기의 상태를 바꾼다.
import type { AccountService } from '../state/types.ts'
import { ApiError } from './apiClient.ts'
import type { AccountApi } from './apiClient.ts'
import type { SyncEngine } from './syncEngine.ts'

const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401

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
      await engine.signIn(await api.verify(email, code))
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
      try {
        await api.deleteAccount()
      } catch (error) {
        if (isSignedOut(error)) await engine.expire()
        throw error
      }
      await engine.forget()
    },
  }
}
