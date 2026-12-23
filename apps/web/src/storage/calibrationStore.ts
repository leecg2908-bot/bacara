// 맞춘 로드 판 영역을 저장한다 (DB 설계 6장). 화면 크기에 대한 비율이라 창 크기가 바뀌어도 같은 곳을 가리킨다.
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

/** 창 크기를 바꿀 때마다 하나씩 늘어나므로 최근 것만 남긴다. */
const MAX_SAVED = 10
/** 창 크기를 조금 바꾼 정도는 같은 비율로 본다. */
const RATIO_TOLERANCE = 0.02

const isShare = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 1
const isLength = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0

function isCalibration(value: unknown): value is Calibration {
  const { id, profileId, region, sourceSize, savedAt } = value as Partial<Calibration>
  if (typeof id !== 'string' || typeof profileId !== 'string' || typeof savedAt !== 'number' || !region || !sourceSize) return false
  const { x, y, width, height } = region
  return (
    [x, y, width, height].every(isShare) &&
    width > 0 &&
    height > 0 &&
    // 비율을 더할 때 생기는 소수 오차는 넘어간다.
    x + width <= 1 + 1e-6 &&
    y + height <= 1 + 1e-6 &&
    isLength(sourceSize.width) &&
    isLength(sourceSize.height)
  )
}

const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height

/** 이 화면에 그대로 쓸 수 있는 영역. saved는 최근에 저장한 것부터 */
export function findCalibration(saved: readonly Calibration[], profileId: string, size: Size): Calibration | undefined {
  const ratio = size.width / size.height
  const usable = saved.filter(
    (one) => one.profileId === profileId && Math.abs(one.sourceSize.width / one.sourceSize.height / ratio - 1) <= RATIO_TOLERANCE,
  )
  return usable.find((one) => sameSize(one.sourceSize, size)) ?? usable[0]
}

export async function createCalibrationStore({ db, now, newId, createChannel = browserChannel }: CalibrationStoreOptions): Promise<CalibrationController> {
  const list = createValue<readonly Calibration[]>([])
  const channel = createChannel(`${db?.name ?? 'none'}:calibrations`)
  /** 읽는 동안 이 탭에서 바꿨으면 읽은 값을 버리고 다시 읽는다. */
  let updates = 0

  const readAll = async (tx: IDBTransaction) => {
    const rows = (await requestResult(tx.objectStore('calibrations').getAll())) as unknown[]
    return rows.filter(isCalibration).sort((a, b) => b.savedAt - a.savedAt)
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

  return {
    getSnapshot: list.getSnapshot,
    subscribe: list.subscribe,

    async save({ profileId, region, sourceSize }) {
      const created: Calibration = { id: newId(), profileId, region, sourceSize, savedAt: now() }
      const withCreated = (rows: readonly Calibration[]) =>
        [created, ...rows.filter((row) => row.profileId !== profileId || !sameSize(row.sourceSize, sourceSize))].slice(0, MAX_SAVED)
      updates += 1
      list.set(withCreated(list.getSnapshot()))
      if (!db) return
      await transact(db, ['calibrations'], 'readwrite', async (tx) => {
        const kept = new Set(withCreated(await readAll(tx)).map((row) => row.id))
        const store = tx.objectStore('calibrations')
        for (const key of await requestResult(store.getAllKeys())) {
          if (!kept.has(String(key))) await requestResult(store.delete(key))
        }
        await requestResult(store.put(created))
      })
      notify()
    },

    async remove(id) {
      updates += 1
      list.set(list.getSnapshot().filter((row) => row.id !== id))
      if (!db) return
      await transact(db, ['calibrations'], 'readwrite', (tx) => requestResult(tx.objectStore('calibrations').delete(id)))
      notify()
    },

    async reload() {
      await read()
      notify()
    },

    dispose: () => channel?.close(),
  }
}
