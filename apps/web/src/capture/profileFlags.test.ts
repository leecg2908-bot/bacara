import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { ScreenProfile } from '@scoreboard/vision'
import { describe, expect, it, vi } from 'vitest'
import { createProfileStore } from './profileFlags.ts'

const base = SCREEN_PROFILES[0]!
const builtIn: ScreenProfile[] = [{ ...base, id: 'a' }, { ...base, id: 'b' }, { ...base, id: 'c', enabled: false }]
const answer = (body: string, status = 200) => async () => new Response(body, { status })
const enabledOf = (store: { getSnapshot(): readonly ScreenProfile[] }) => store.getSnapshot().filter((profile) => profile.enabled).map((profile) => profile.id)

describe('화면 프로필 끄기', () => {
  it('배포된 파일이 끈 프로필만 끈다. 앱에서 꺼 둔 것을 켜지는 않는다', async () => {
    const store = createProfileStore({ fetch: answer('{"disabled":["b","모르는 이름"]}'), builtIn })
    expect(enabledOf(store)).toEqual(['a', 'b'])
    await store.refresh()
    expect(enabledOf(store)).toEqual(['a'])
    expect(store.getSnapshot().map((profile) => profile.id)).toEqual(['a', 'b', 'c'])
  })

  it('저장된 파일이 아니라 서버의 파일을 읽는다', async () => {
    const fetch = vi.fn(answer('{"disabled":[]}'))
    await createProfileStore({ fetch, builtIn }).refresh()
    expect(fetch).toHaveBeenCalledWith('/config/profiles.json', expect.objectContaining({ cache: 'no-store' }))
  })

  it('파일이 바뀔 때만 알리고, 다시 켜면 되돌린다', async () => {
    let body = '{"disabled":["a"]}'
    const store = createProfileStore({ fetch: async () => new Response(body), builtIn })
    const listener = vi.fn()
    store.subscribe(listener)
    await store.refresh()
    await store.refresh()
    expect(listener).toHaveBeenCalledOnce()
    body = '{"disabled":[]}'
    await store.refresh()
    expect(enabledOf(store)).toEqual(['a', 'b'])
  })

  it.each([
    ['오류 응답', answer('{"disabled":["a"]}', 500)],
    ['파일 대신 온 앱 화면', answer('<!doctype html>')],
    ['형식이 다른 파일', answer('{"disabled":"a"}')],
    ['비어 있는 파일', answer('null')],
    ['끊긴 연결', async () => Promise.reject(new TypeError('offline'))],
  ])('%s이면 지금 값을 그대로 쓴다', async (_, fetch) => {
    let next: () => Promise<Response> = answer('{"disabled":["b"]}')
    const store = createProfileStore({ fetch: () => next(), builtIn })
    await store.refresh()
    next = fetch
    await expect(store.refresh()).resolves.toBeUndefined()
    expect(enabledOf(store)).toEqual(['a'])
  })

  it('배포할 파일은 형식이 맞고 없는 프로필을 적지 않았다', async () => {
    const body = readFileSync(join(import.meta.dirname, '../../public/config/profiles.json'), 'utf8')
    const { disabled } = JSON.parse(body) as { disabled: string[] }
    expect(disabled.filter((id) => !SCREEN_PROFILES.some((profile) => profile.id === id))).toEqual([])
    const store = createProfileStore({ fetch: answer(body) })
    await store.refresh()
    expect(store.getSnapshot()).toHaveLength(SCREEN_PROFILES.length)
  })
})
