// 배포된 정적 파일로 문제가 생긴 화면 프로필을 끈다 (TRD 11장). 앱을 새로 배포하지 않아도 된다.
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { ScreenProfile } from '@scoreboard/vision'
import type { ProfileStore } from '../state/types.ts'
import { createValue } from '../state/value.ts'

export interface ProfileStoreOptions {
  fetch: typeof fetch
  builtIn?: readonly ScreenProfile[]
}

const TIMEOUT_MS = 5000

/** 형식은 { "disabled": ["프로필 ID"] }. 끄기만 하고, 앱에서 꺼 둔 프로필을 켜지는 못한다. */
function disabledIds(body: unknown): string[] | null {
  const { disabled } = (body ?? {}) as { disabled?: unknown }
  return Array.isArray(disabled) && disabled.every((id) => typeof id === 'string') ? disabled : null
}

export function createProfileStore({ fetch, builtIn = SCREEN_PROFILES }: ProfileStoreOptions): ProfileStore {
  const profiles = createValue(builtIn)
  let current = ''
  return {
    getSnapshot: profiles.getSnapshot,
    subscribe: profiles.subscribe,
    async refresh() {
      try {
        const response = await fetch('/config/profiles.json', { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
        const disabled = response.ok ? disabledIds(await response.json()) : null
        if (!disabled || current === disabled.join()) return
        current = disabled.join()
        profiles.set(builtIn.map((profile) => ({ ...profile, enabled: profile.enabled && !disabled.includes(profile.id) })))
      } catch {
        // 읽지 못하면 지금 값을 그대로 쓴다.
      }
    },
  }
}
