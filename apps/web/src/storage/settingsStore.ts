// 설정 저장. 키마다 한 줄이라 두 탭이 서로 다른 설정을 바꿔도 덮어쓰지 않는다.
import type { Locale, Settings } from '@scoreboard/core'
import type { SettingsStore } from '../state/types.ts'
import { browserChannel, requestResult, transact, type ChannelFactory } from './db.ts'

export interface SettingsStoreOptions {
  db: IDBDatabase | null
  /** 브라우저의 첫 번째 언어 태그 */
  detectLocale: () => string
  createChannel?: ChannelFactory
}

const isBoolean = (value: unknown) => typeof value === 'boolean'

const validators: { [K in keyof Settings]-?: (value: unknown) => boolean } = {
  locale: (value) => value === 'ko' || value === 'en' || value === 'zh-Hans',
  markStyle: (value) => value === 'latin' || value === 'hanzi',
  haptics: isBoolean,
  leftHanded: isBoolean,
  shortcutsEnabled: isBoolean,
  holdSound: isBoolean,
  onboardingAcceptedAt: (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0,
}
const keys = Object.keys(validators) as (keyof Settings)[]

const defaults: Omit<Settings, 'locale'> = {
  markStyle: 'latin',
  haptics: true,
  leftHanded: false,
  shortcutsEnabled: true,
  holdSound: false,
}

/** 번체 사용자도 영어보다 간체를 읽기 쉽다고 보고 zh는 모두 zh-Hans로 둔다. */
export function localeFromLanguage(language: string): Locale {
  const primary = language.toLowerCase().split('-')[0]
  if (primary === 'ko') return 'ko'
  return primary === 'zh' ? 'zh-Hans' : 'en'
}

export async function createSettingsStore(
  options: SettingsStoreOptions,
): Promise<SettingsStore & { dispose(): void }> {
  const { db } = options
  const fallback: Settings = { ...defaults, locale: localeFromLanguage(options.detectLocale()) }
  const listeners = new Set<() => void>()
  const channel = (options.createChannel ?? browserChannel)(`${db?.name ?? 'none'}:settings`)
  let snapshot = fallback
  /** 읽는 동안 이 탭에서 바꿨으면 읽은 값을 버리고 다시 읽는다. */
  let updates = 0

  function publish(next: Settings) {
    if (keys.every((key) => next[key] === snapshot[key])) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const readStored = () =>
    transact(db, ['settings'], 'readonly', async (tx) => {
      const found: Partial<Record<keyof Settings, unknown>> = {}
      for (const key of keys) {
        const row = (await requestResult(tx.objectStore('settings').get(key))) as { value: unknown } | undefined
        if (row && validators[key](row.value)) found[key] = row.value
      }
      return found as Partial<Settings>
    })

  async function reload(): Promise<void> {
    const before = updates
    const found = await readStored()
    if (before !== updates) return reload()
    publish({ ...fallback, ...found })
  }

  if (channel) channel.onmessage = () => void reload().catch(() => {})

  try {
    const found = await readStored()
    if (found.locale === undefined) {
      await transact(db, ['settings'], 'readwrite', async (tx) => {
        const store = tx.objectStore('settings')
        const row = (await requestResult(store.get('locale'))) as { value: unknown } | undefined
        if (!row || !validators.locale(row.value)) {
          await requestResult(store.put({ key: 'locale', value: fallback.locale }))
        }
      })
    }
    await reload()
  } catch {
    // DB를 쓸 수 없으면 기본값으로 동작한다.
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async update(patch) {
      const entries = keys
        .filter((key) => Object.hasOwn(patch, key))
        .map((key) => [key, patch[key]] as const)
        .filter(([key, value]) =>
          value === undefined ? key === 'onboardingAcceptedAt' : validators[key](value),
        )
      if (entries.length === 0) return
      const next = { ...snapshot, ...Object.fromEntries(entries) } as Settings
      if (next.onboardingAcceptedAt === undefined) delete next.onboardingAcceptedAt
      updates++
      publish(next)
      if (!db) return
      await transact(db, ['settings'], 'readwrite', async (tx) => {
        const store = tx.objectStore('settings')
        for (const [key, value] of entries) {
          if (value === undefined) await requestResult(store.delete(key))
          else await requestResult(store.put({ key, value }))
        }
      })
      channel?.postMessage('changed')
    },
    dispose() {
      listeners.clear()
      channel?.close()
    },
  }
}
