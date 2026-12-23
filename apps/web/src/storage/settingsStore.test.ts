import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeChannels, until } from '../state/testing/fakes.ts'
import { openDb, requestResult, transact } from './db.ts'
import { createSettingsStore, localeFromLanguage } from './settingsStore.ts'

afterEach(() => vi.restoreAllMocks())

async function setup(language = 'ko-KR') {
  const db = await openDb('t', new IDBFactory())
  const channels = createFakeChannels()
  const make = (lang = language) =>
    createSettingsStore({ db, detectLocale: () => lang, createChannel: channels })
  return { db, make }
}

describe('설정', () => {
  it('기본값을 준다. 확인 요청 소리는 꺼져 있다', async () => {
    const { make } = await setup()
    expect((await make()).getSnapshot()).toEqual({
      locale: 'ko', markStyle: 'latin', haptics: true, leftHanded: false, shortcutsEnabled: true, holdSound: false,
    })
  })

  it.each([
    ['ko', 'ko'], ['ko-KR', 'ko'], ['zh-CN', 'zh-Hans'], ['zh-Hans-HK', 'zh-Hans'], ['zh-SG', 'zh-Hans'],
    ['zh', 'zh-Hans'], ['zh-TW', 'zh-Hans'], ['en-US', 'en'], ['ja', 'en'], ['', 'en'], ['kok-IN', 'en'],
  ])('%s -> %s', (language, locale) => {
    expect(localeFromLanguage(language)).toBe(locale)
  })

  it('언어는 처음에만 정한다', async () => {
    const { make } = await setup()
    await make('ko')
    expect((await make('en')).getSnapshot().locale).toBe('ko')
  })

  it('저장하고 다시 읽으며 값이 바뀔 때만 새 객체를 만든다', async () => {
    const { make } = await setup()
    const store = await make()
    const listener = vi.fn()
    store.subscribe(listener)
    const first = store.getSnapshot()
    await store.update({ haptics: true })
    expect(store.getSnapshot()).toBe(first)
    expect(listener).not.toHaveBeenCalled()
    await store.update({ leftHanded: true, onboardingAcceptedAt: 5 })
    expect(listener).toHaveBeenCalledOnce()
    expect((await make()).getSnapshot()).toMatchObject({ leftHanded: true, onboardingAcceptedAt: 5 })
  })

  it('허용 목록 밖의 저장 값은 기본값으로 읽는다', async () => {
    const { db, make } = await setup()
    await transact(db, ['settings'], 'readwrite', async (tx) => {
      const store = tx.objectStore('settings')
      await requestResult(store.put({ key: 'locale', value: 'fr' }))
      await requestResult(store.put({ key: 'markStyle', value: 3 }))
      await requestResult(store.put({ key: 'holdSound', value: 'yes' }))
      await requestResult(store.put({ key: 'onboardingAcceptedAt', value: -1 }))
    })
    const snapshot = (await make('en')).getSnapshot()
    expect(snapshot).toMatchObject({ locale: 'en', markStyle: 'latin', holdSound: false })
    expect(snapshot.onboardingAcceptedAt).toBeUndefined()
  })

  it('다른 탭에서 바꾼 설정을 반영한다', async () => {
    const { make } = await setup()
    const here = await make()
    const there = await make()
    await there.update({ markStyle: 'hanzi' })
    await until(() => here.getSnapshot().markStyle === 'hanzi')
  })

  it('DB를 열 수 없으면 기본값으로 동작하고 메모리에서 바꾼다', async () => {
    const store = await createSettingsStore({ db: null, detectLocale: () => 'en', createChannel: () => null })
    expect(store.getSnapshot().locale).toBe('en')
    await store.update({ haptics: false })
    expect(store.getSnapshot().haptics).toBe(false)
  })

  it('저장에 실패하면 거절하되 화면 값은 바꾼다', async () => {
    const { make } = await setup()
    const store = await make()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await expect(store.update({ haptics: false })).rejects.toThrow()
    expect(store.getSnapshot().haptics).toBe(false)
  })
})
