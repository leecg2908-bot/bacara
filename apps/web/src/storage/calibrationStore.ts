// 맞춘 로드 판 영역을 저장한다 (DB 설계 6장). 화면 크기에 대한 비율이라 창 크기가 바뀌어도 같은 곳을 가리킨다.
import { MAX_OUTSIDE } from '@scoreboard/vision'
import type { Calibration } from '@scoreboard/vision'
import type { CalibrationStore } from '../state/types.ts'
import { createValue } from '../state/value.ts'
import { browserChannel, requestResult, transact, type ChannelFactory } from './db.ts'

export interface CalibrationStoreOptions {
  db: IDBDatabase | null
  now: () => number
  newId: () => string
  createChannel?: ChannelFactory
}

export interface CalibrationController extends CalibrationStore {
  /** 이 저장소를 거치지 않고 지운 뒤에 부른다. 다른 탭에도 알린다. */
  reload(): Promise<void>
  dispose(): void
}

type Size = Calibration['sourceSize']

const byRecent = (a: Calibration, b: Calibration) => b.savedAt - a.savedAt

/** 창 모양을 바꿀 때마다 하나씩 늘어나므로 최근 것만 남긴다. */
const MAX_SAVED = 10
/** 창 크기를 조금 바꾼 정도는 같은 비율로 본다. */
const RATIO_TOLERANCE = 0.02

const isLength = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
/** 자동으로 찾은 영역은 화면 끝을 조금 넘을 수 있다. 비율을 더할 때 생기는 소수 오차도 넘어간다. */
const isInside = (start: unknown, length: unknown) =>
  typeof start === 'number' && isLength(length) && start >= -MAX_OUTSIDE - 1e-6 && start + length <= 1 + MAX_OUTSIDE + 1e-6

function isCalibration(value: unknown): value is Calibration {
  const { id, profileId, region, sourceSize, savedAt } = value as Partial<Calibration>
  if (typeof id !== 'string' || typeof profileId !== 'string' || typeof savedAt !== 'number' || !region || !sourceSize) return false
  return isInside(region.x, region.width) && isInside(region.y, region.height) && isLength(sourceSize.width) && isLength(sourceSize.height)
}

const fits = (one: Calibration, profileId: string, { width, height }: Size) =>
  one.profileId === profileId && Math.abs((one.sourceSize.width / one.sourceSize.height) * (height / width) - 1) <= RATIO_TOLERANCE

/** 이 화면에 그대로 쓸 수 있는 영역. saved는 최근에 저장한 것부터 */
export const findCalibration = (saved: readonly Calibration[], profileId: string, size: Size): Calibration | undefined =>
  saved.find((one) => fits(one, profileId, size))

export async function createCalibrationStore({ db, now, newId, createChannel = browserChannel }: CalibrationStoreOptions): Promise<CalibrationController> {
  const list = createValue<readonly Calibration[]>([])
  const channel = createChannel(`${db?.name ?? 'none'}:calibrations`)
  /** 읽는 동안 이 탭에서 바꿨으면 읽은 값을 버리고 다시 읽는다. */
  let updates = 0

  const readAll = async (tx: IDBTransaction) => {
    const rows = (await requestResult(tx.objectStore('calibrations').getAll())) as unknown[]
    return rows.filter(isCalibration).sort(byRecent)
  }

  async function read(): Promise<void> {
    const before = updates
    const found = await transact(db, ['calibrations'], 'readonly', readAll)
    if (before !== updates) return read()
    if (JSON.stringify(found) !== JSON.stringify(list.getSnapshot())) list.set(found)
  }

  const notify = () => channel?.postMessage('changed')
  if (channel) channel.onmessage = () => void read().catch(() => {})
  // DB를 쓸 수 없으면 이번 실행 동안 메모리에만 둔다.
  await read().catch(() => {})

  async function put(area: Calibration): Promise<void> {
    // 되돌린 영역이 가장 오래되었어도 남도록 먼저 넣고 자른다.
    const withArea = (rows: readonly Calibration[]) => [area, ...rows.filter((row) => !fits(row, area.profileId, area.sourceSize))].slice(0, MAX_SAVED).sort(byRecent)
    updates += 1
    list.set(withArea(list.getSnapshot()))
    if (!db) return
    await transact(db, ['calibrations'], 'readwrite', async (tx) => {
      const kept = new Set(withArea(await readAll(tx)).map((row) => row.id))
      const store = tx.objectStore('calibrations')
      for (const key of await requestResult(store.getAllKeys())) {
        if (!kept.has(String(key))) await requestResult(store.delete(key))
      }
      await requestResult(store.put(area))
    })
    notify()
  }

  return {
    getSnapshot: list.getSnapshot,
    subscribe: list.subscribe,

    save: ({ profileId, region, sourceSize }) => put({ id: newId(), profileId, region, sourceSize, savedAt: now() }),
    restore: put,

    async remove(id) {
      if (db) await transact(db, ['calibrations'], 'readwrite', (tx) => requestResult(tx.objectStore('calibrations').delete(id)))
      updates += 1
      list.set(list.getSnapshot().filter((row) => row.id !== id))
      notify()
    },

    async reload() {
      await read()
      notify()
    },

    dispose: () => channel?.close(),
  }
}
