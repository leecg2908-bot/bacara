import type { Calibration } from '@scoreboard/vision'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeChannels, createIds, until } from '../state/testing/fakes.ts'
import { createCalibrationStore, findCalibration } from './calibrationStore.ts'
import { openDb, requestResult, transact } from './db.ts'

afterEach(() => vi.restoreAllMocks())

const REGION = { x: 0.1, y: 0.5, width: 0.4, height: 0.2 }
const area = (patch: Partial<Calibration> = {}) => ({ profileId: 'a', region: REGION, sourceSize: { width: 1600, height: 900 }, ...patch })

async function setup() {
  const db = await openDb('t', new IDBFactory())
  const channels = createFakeChannels()
  const newId = createIds()
  let time = 100
  const make = () => createCalibrationStore({ db, createChannel: channels, newId, now: () => (time += 1) })
  return { db, make }
}

describe('화면 영역 저장', () => {
  it('저장한 영역을 다시 열어도 읽고, 최근에 저장한 것부터 준다', async () => {
    const { make } = await setup()
    const store = await make()
    expect(store.getSnapshot()).toEqual([])
    await store.save(area())
    await store.save(area({ sourceSize: { width: 800, height: 600 } }))
    const saved = (await make()).getSnapshot()
    expect(saved).toEqual(store.getSnapshot())
    expect(saved.map((one) => one.sourceSize.width)).toEqual([800, 1600])
    expect(saved[1]).toEqual({ id: expect.any(String), profileId: 'a', region: REGION, sourceSize: { width: 1600, height: 900 }, savedAt: 101 })
  })

  // 비율이 같으면 크기가 달라도 같은 영역을 쓰므로, 둘 다 남기면 하나를 지워도 다음 연결에서 다시 맞추지 않는다.
  it('같은 프로필과 가로세로 비율로 다시 맞추면 바꾼다', async () => {
    const { make } = await setup()
    const store = await make()
    await store.save(area())
    await store.save(area({ region: { ...REGION, x: 0.3 }, sourceSize: { width: 1280, height: 720 } }))
    await store.save(area({ profileId: 'b' }))
    await store.save(area({ sourceSize: { width: 900, height: 1600 } }))
    expect((await make()).getSnapshot().map(({ profileId, region, sourceSize }) => [profileId, region.x, sourceSize.width])).toEqual([
      ['a', 0.1, 900],
      ['b', 0.1, 1600],
      ['a', 0.3, 1280],
    ])
  })

  it('창 모양을 자주 바꿔도 최근 10개만 남긴다', async () => {
    const { make } = await setup()
    const store = await make()
    for (let width = 1000; width <= 2100; width += 100) await store.save(area({ sourceSize: { width, height: 500 } }))
    const widths = (await make()).getSnapshot().map((one) => one.sourceSize.width)
    expect(widths).toHaveLength(10)
    expect([widths[0], widths[9]]).toEqual([2100, 1200])
  })

  it('지우면 다른 탭에서도 사라진다', async () => {
    const { make } = await setup()
    const [here, there] = [await make(), await make()]
    await here.save(area())
    await until(() => there.getSnapshot().length === 1)
    await there.remove(there.getSnapshot()[0]?.id ?? '')
    await until(() => here.getSnapshot().length === 0)
    expect((await make()).getSnapshot()).toEqual([])
  })

  it('지운 영역을 되돌리면 저장한 때와 차례가 그대로다', async () => {
    const { make } = await setup()
    const store = await make()
    for (const width of [1000, 1200, 1400]) await store.save(area({ sourceSize: { width, height: 500 } }))
    const before = store.getSnapshot()
    await store.remove(before[1]!.id)
    await store.restore(before[1]!)
    expect(store.getSnapshot()).toEqual(before)
    expect((await make()).getSnapshot()).toEqual(before)
  })

  it('되돌린 영역은 가장 오래되었어도 남기고, 그사이 같은 비율로 다시 맞춘 것은 바꾼다', async () => {
    const { make } = await setup()
    const store = await make()
    for (let width = 1000; width <= 1900; width += 100) await store.save(area({ sourceSize: { width, height: 500 } }))
    const oldest = store.getSnapshot().at(-1)!
    await store.remove(oldest.id)
    await store.save(area({ sourceSize: { width: 2000, height: 500 } }))
    await store.save(area({ sourceSize: { width: 2000, height: 1000 } }))
    await store.restore(oldest)
    const saved = (await make()).getSnapshot()
    expect(saved).toEqual(store.getSnapshot())
    expect(saved).toHaveLength(10)
    expect(saved.at(-1)).toEqual(oldest)
    expect(saved.filter((one) => one.sourceSize.width / one.sourceSize.height === 2)).toEqual([oldest])
  })

  it('기기에서 지우지 못하면 목록에도 그대로 둔다', async () => {
    const { make } = await setup()
    const store = await make()
    await store.save(area())
    const saved = store.getSnapshot()
    const broken = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await expect(store.remove(saved[0]?.id ?? '')).rejects.toThrow()
    expect(store.getSnapshot()).toEqual(saved)
    broken.mockRestore()
    await store.remove(saved[0]?.id ?? '')
    expect(store.getSnapshot()).toEqual([])
  })

  it('자동으로 찾은 영역이 화면 끝을 조금 넘어도 다시 읽는다', async () => {
    const { make } = await setup()
    const region = { x: -0.002, y: 0.5, width: 1.004, height: 0.2 }
    await (await make()).save(area({ region }))
    expect((await make()).getSnapshot().map((one) => one.region)).toEqual([region])
  })

  it('형식이 맞지 않는 저장 값은 버린다', async () => {
    const { db, make } = await setup()
    await transact(db, ['calibrations'], 'readwrite', async (tx) => {
      const store = tx.objectStore('calibrations')
      const good = { ...area(), id: 'good', savedAt: 1 }
      for (const row of [
        good,
        { ...good, id: 'outside', region: { ...REGION, x: 0.8 } },
        { ...good, id: 'flat', region: { ...REGION, height: 0 } },
        { ...good, id: 'nan', region: { ...REGION, y: Number.NaN } },
        { ...good, id: 'text', sourceSize: { width: '1600', height: 900 } },
        { ...good, id: 'none', region: undefined },
      ]) await requestResult(store.put(row))
    })
    expect((await make()).getSnapshot().map((one) => one.id)).toEqual(['good'])
  })

  it('저장소가 없거나 저장에 실패해도 이번에는 쓸 수 있다', async () => {
    const memory = await createCalibrationStore({ db: null, createChannel: () => null, newId: createIds(), now: () => 1 })
    await memory.save(area())
    expect(memory.getSnapshot()).toHaveLength(1)

    const { make } = await setup()
    const store = await make()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await expect(store.save(area())).rejects.toThrow()
    expect(store.getSnapshot()).toHaveLength(1)
  })

  it('기기 기록을 모두 지운 뒤 다시 읽으면 비어 있다', async () => {
    const { db, make } = await setup()
    const [here, there] = [await make(), await make()]
    await here.save(area())
    await until(() => there.getSnapshot().length === 1)
    await transact(db, ['calibrations'], 'readwrite', (tx) => requestResult(tx.objectStore('calibrations').clear()))
    await here.reload()
    expect(here.getSnapshot()).toEqual([])
    await until(() => there.getSnapshot().length === 0)
  })
})

describe('저장된 영역 고르기', () => {
  const saved = (id: string, width: number, height: number, profileId = 'a'): Calibration => ({ ...area({ profileId, sourceSize: { width, height } }), id, savedAt: 1 })

  it('창 크기가 바뀌어도 가로세로 비율이 같으면 같은 위치를 가리킨다', () => {
    const list = [saved('wide', 1600, 900)]
    const found = findCalibration(list, 'a', { width: 1280, height: 720 })
    expect(found?.region).toEqual(REGION)
    // 비율로 저장했으므로 두 크기에서 화면의 같은 곳이다.
    expect([REGION.x * 1600, REGION.x * 1280]).toEqual([160, 128])
    expect(findCalibration(list, 'a', { width: 1283, height: 720 })?.id).toBe('wide')
  })

  it('비율이나 프로필이 다르면 쓰지 않는다', () => {
    const list = [saved('wide', 1600, 900)]
    expect(findCalibration(list, 'a', { width: 900, height: 1600 })).toBeUndefined()
    expect(findCalibration(list, 'b', { width: 1600, height: 900 })).toBeUndefined()
  })
})
