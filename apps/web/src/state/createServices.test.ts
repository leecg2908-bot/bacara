import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb, requestResult, transact } from '../storage/db.ts'
import { createServices, UNDO_WINDOW_MS, type ServicesOptions } from './createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from './testing/fakes.ts'

function world(overrides: ServicesOptions = {}) {
  const factory = new IDBFactory()
  const clock = { t: 1000 }
  const timer = createManualTimer()
  const options: ServicesOptions = {
    dbName: 't',
    indexedDB: factory,
    now: () => ++clock.t,
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: timer.schedule,
    env: {
      navigator: { onLine: true, userAgent: 'x' },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    ...overrides,
  }
  return { factory, clock, timer, make: () => createServices(options) }
}

/** 로그인과 동기화에 답하는 서버. 받은 요청을 모아 둔다. */
function fakeApi() {
  const requests: string[] = []
  const send: typeof fetch = async (input, init) => {
    const path = String(input)
    requests.push(`${init?.method} ${path.replace(/[0-9a-f-]{36}/, ':id').replace(/\?.*/, '')}`)
    if (path.endsWith('/auth/verify')) return Response.json({ id: 'a', email: 'me@example.com', locale: 'ko', plan: 'free' })
    if (path.endsWith('/auth/logout')) return new Response(null, { status: 204 })
    if (init?.method === 'PUT') return Response.json({ revision: 1, updatedAt: 5 })
    return Response.json({ shoes: [], nextCursor: null, hasMore: false })
  }
  return { requests, send }
}

const B = { winner: 'banker', playerPair: false, bankerPair: false } as const

describe('createServices', () => {
  it('새로 열어도 기록과 설정이 남는다', async () => {
    const { make } = world()
    const first = await make()
    first.recorder.record(B)
    await first.settings.update({ leftHanded: true })
    first.dispose()
    const second = await make()
    await second.device.claimWriter()
    expect(second.recorder.getSnapshot().shoe?.rounds).toHaveLength(1)
    expect(second.settings.getSnapshot().leftHanded).toBe(true)
    expect(second.device.getSnapshot()).toMatchObject({ saveState: 'saved', isWriter: true })
  })

  it('슈를 지우고 곧바로 다시 열어도, 되돌릴 시간이 끝나면 지워진다', async () => {
    const { make, clock, timer } = world()
    const first = await make()
    first.recorder.record(B)
    await until(() => first.device.getSnapshot().saveState === 'saved')
    const { id } = first.recorder.getSnapshot().shoe!
    await first.shoes.hide(id)
    first.dispose()
    const second = await make()
    expect(await second.shoes.get(id)).toBeTruthy()
    clock.t += UNDO_WINDOW_MS
    timer.fire()
    await vi.waitFor(async () => expect(await second.shoes.get(id)).toBeUndefined())
  })

  it.each([
    ['받아들여도', async () => true],
    ['거절해도', async () => false],
    ['오류를 내도', async () => { throw new TypeError('broken') }],
  ] as [string, () => Promise<boolean>][])('판을 처음 저장하면 기록을 지우지 말아 달라고 한 번만 부탁한다. 브라우저가 %s 기록은 그대로 이어진다', async (_, answer) => {
    const persist = vi.fn(answer)
    const { make } = world({ env: { navigator: { onLine: true, userAgent: 'x', storage: { persist } }, addEventListener: () => {}, removeEventListener: () => {} } })
    const { recorder, device } = await make()
    const save = async () => {
      recorder.record(B)
      await until(() => device.getSnapshot().saveState === 'saved')
    }
    // 지킬 기록이 없을 때 물으면 왜 묻는지 알 수 없다.
    expect(persist).not.toHaveBeenCalled()
    await save()
    expect(persist).toHaveBeenCalledTimes(1)
    await save()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(recorder.getSnapshot().shoe?.rounds).toHaveLength(2)
  })

  it('시작할 때 되돌리기 시간이 지난 숨긴 슈를 지운다', async () => {
    const { make, clock } = world()
    const first = await make()
    const shoe = await first.shoes.create()
    await first.shoes.hide(shoe.id)
    first.dispose()
    clock.t += UNDO_WINDOW_MS
    expect(UNDO_WINDOW_MS).toBe(8000)
    const second = await make()
    expect(await second.shoes.get(shoe.id)).toBeUndefined()
  })

  it('기기 기록을 지워도 언어와 설정은 남는다', async () => {
    const { make, factory } = world()
    const services = await make()
    await services.settings.update({ locale: 'zh-Hans', markStyle: 'hanzi' })
    services.recorder.record(B)
    const db = await openDb('t', factory)
    await transact(db, ['calibrations'], 'readwrite', async (tx) => {
      await requestResult(tx.objectStore('calibrations').put({ id: 'c' }))
    })
    await services.clearDevice()
    const counts = await transact(db, ['shoes', 'outbox', 'calibrations'], 'readonly', async (tx) => [
      await requestResult(tx.objectStore('shoes').count()),
      await requestResult(tx.objectStore('outbox').count()),
      await requestResult(tx.objectStore('calibrations').count()),
    ])
    expect(counts).toEqual([0, 0, 0])
    expect(services.settings.getSnapshot()).toMatchObject({ locale: 'zh-Hans', markStyle: 'hanzi' })
    expect(services.recorder.getSnapshot().shoe).toBeNull()
    services.dispose()
  })

  it('두 탭 중 나중 탭은 claimWriter 뒤에 기록한다', async () => {
    const { make } = world()
    const first = await make()
    const second = await make()
    expect(second.device.getSnapshot().isWriter).toBe(false)
    first.recorder.record(B)
    await second.device.claimWriter()
    expect(second.recorder.record(B)).toBeNull()
    await until(() => first.recorder.getSnapshot().shoe?.rounds.length === 2)
    expect(first.device.getSnapshot().isWriter).toBe(false)
  })

  it('DB를 열 수 없어도 시작하고 저장 실패를 알린다', async () => {
    const { make } = world({ indexedDB: null })
    const services = await make()
    expect(services.settings.getSnapshot().locale).toBe('ko')
    expect(services.recorder.record(B)).toBeNull()
    await until(() => services.device.getSnapshot().saveState === 'failed')
    expect(services.recorder.getSnapshot().shoe?.rounds).toHaveLength(1)
  })
})

it('저장과 잠금을 모두 막은 브라우저에서도 이 탭에서 기록하고 저장 실패를 알린다', async () => {
  const denied = () => new DOMException('The request was denied.', 'SecurityError')
  const { make } = world({
    indexedDB: { open: () => { throw denied() } } as unknown as IDBFactory,
    locks: { request: () => Promise.reject(denied()) },
    createChannel: () => null,
  })
  const { device, recorder } = await make()
  expect(device.getSnapshot().isWriter).toBe(true)
  expect(recorder.record(B)).toBeNull()
  await until(() => device.getSnapshot().saveState === 'failed')
  expect(recorder.getSnapshot().shoe?.rounds).toHaveLength(1)
})

it('다른 탭이 기록하고 있으면 기기 기록을 지우지 않는다', async () => {
  const { make } = world()
  const first = await make()
  first.recorder.record(B)
  await until(() => first.device.getSnapshot().saveState === 'saved')
  const second = await make()
  await expect(second.clearDevice()).rejects.toThrow()
  expect(await first.shoes.list()).toHaveLength(1)
  expect(first.recorder.getSnapshot().shoe?.rounds).toHaveLength(1)
})

describe('동기화 연결', () => {
  it('로그인하기 전에는 서버에 아무것도 보내지 않고, 로그인하면 기기의 슈를 올린다', async () => {
    const { requests, send } = fakeApi()
    const { make } = world({ fetch: send })
    const services = await make()
    expect(services.recorder.record(B)).toBeNull()
    await until(() => services.device.getSnapshot().saveState === 'saved')
    await services.sync.syncNow()
    // 올리지 않은 수는 저장된 뒤 따로 센다.
    await until(() => services.sync.getSnapshot().pendingCount === 1)
    expect(services.sync.getSnapshot()).toEqual({ state: 'off', pendingCount: 1 })
    expect(requests).toEqual([])

    await services.account.verify('me@example.com', '123456')
    await services.sync.syncNow()
    expect(requests).toEqual(['POST /api/v1/auth/verify', 'GET /api/v1/shoes', 'PUT /api/v1/shoes/:id'])
    expect(services.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0 })

    services.dispose()
    const again = await make()
    expect(again.account.getSnapshot()).toEqual({ status: 'signed-in', email: 'me@example.com' })
  })

  it('한 탭에서 로그인하거나 로그아웃하면 다른 탭에도 드러난다', async () => {
    const { make } = world({ fetch: fakeApi().send })
    const [first, second] = [await make(), await make()]
    await first.account.verify('me@example.com', '123456')
    await until(() => second.account.getSnapshot().status === 'signed-in')
    await first.account.logout(false)
    await until(() => second.account.getSnapshot().status === 'signed-out')
  })
})

describe('버튼을 누르지 않아도 동기화하는 때', () => {
  const PUT = 'PUT /api/v1/shoes/:id'
  afterEach(() => vi.unstubAllGlobals())

  /** 로그인해 한 번 맞춘 탭 */
  async function signedIn() {
    const { requests, send } = fakeApi()
    const app = Object.assign(new EventTarget(), { navigator: { onLine: true, userAgent: 'x' } })
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    vi.stubGlobal('document', page)
    const jobs = new Map<() => void, number>()
    const { make } = world({
      fetch: send,
      env: app,
      schedule(job, ms) {
        jobs.set(job, ms)
        return () => void jobs.delete(job)
      },
    })
    /** ms 안에 하기로 한 일을 한다. */
    const pass = (ms: number) => {
      for (const [job, wait] of [...jobs]) if (wait <= ms && jobs.delete(job)) job()
    }
    const services = await make()
    await services.account.verify('me@example.com', '123456')
    await services.sync.syncNow()
    requests.length = 0
    const record = async () => {
      expect(services.recorder.record(B)).toBeNull()
      await until(() => services.sync.getSnapshot().pendingCount === 1)
    }
    return { services, make, requests, app, page, pass, record }
  }

  it('판을 적으면 5초 안에 올린다', async () => {
    const { requests, pass, record } = await signedIn()
    await record()
    pass(5_000)
    await until(() => requests.includes(PUT))
  })

  it('적은 것이 없어도 1분 안에 다른 기기의 기록을 받는다', async () => {
    const { requests, pass } = await signedIn()
    pass(60_000)
    await until(() => requests.includes('GET /api/v1/shoes'))
  })

  it('올리지 못한 채 닫은 앱을 다시 열면 바로 올린다', async () => {
    const { services, make, requests, app, pass, record } = await signedIn()
    app.navigator.onLine = false
    await record()
    services.dispose()
    app.navigator.onLine = true
    await make()
    pass(0)
    await until(() => requests.includes(PUT))
  })

  it.each([
    ['인터넷이 다시 이어지면', 'online'],
    ['화면이 다시 보이면', 'visibilitychange'],
  ])('%s 기다리지 않고 올린다', async (_, type) => {
    const { requests, app, page, record } = await signedIn()
    app.navigator.onLine = false
    await record()
    app.navigator.onLine = true
    const target = type === 'online' ? app : page
    target.dispatchEvent(new Event(type))
    await until(() => requests.includes(PUT))
  })
})
