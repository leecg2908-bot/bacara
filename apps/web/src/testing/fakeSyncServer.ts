// 테스트와 데모에서 쓰는 메모리 서버. functions/api/v1의 약속(TRD 7장)을 그대로 따른다.
import { toSyncShoe } from '@scoreboard/core'
import type { Shoe, SyncShoe } from '@scoreboard/core'
import { ApiError } from '../sync/apiClient.ts'
import type { SyncApi } from '../sync/apiClient.ts'

export function createFakeServer({ pageSize = 50 } = {}) {
  const rows = new Map<string, SyncShoe>()
  let clock = 10_000
  /** 다음 요청에 끼어들 동작. 요청이 처리되기 전이나 처리된 뒤에 실패시킨다. */
  let interrupt: ((method: string, when: 'before' | 'after') => void) | null = null
  const log: string[] = []

  const conflict = (row?: SyncShoe) => new ApiError(409, 'REVISION_CONFLICT', { conflictShoe: row ? structuredClone(row) : null })
  async function handle<T>(method: string, detail: string, job: () => T): Promise<T> {
    log.push(`${method} ${detail}`)
    interrupt?.(method, 'before')
    const result = job()
    interrupt?.(method, 'after')
    return result
  }

  const api: SyncApi = {
    listShoes: (cursor) =>
      handle('GET', cursor ?? '', () => {
        const [time = '0', id = ''] = (cursor ?? '0').split('_')
        const after = [...rows.values()]
          .filter((row) => row.updatedAt > Number(time) || (row.updatedAt === Number(time) && row.id > id))
          .sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1))
        const page = after.slice(0, pageSize)
        const last = page.at(-1)
        return { shoes: structuredClone(page), nextCursor: last ? `${last.updatedAt}_${last.id}` : null, hasMore: after.length > page.length }
      }),
    putShoe: (shoe: Shoe) =>
      handle('PUT', shoe.id, () => {
        const row = rows.get(shoe.id)
        if (row ? row.deletedAt !== undefined || row.revision !== shoe.revision : shoe.revision !== 0) throw conflict(row)
        clock += 10
        const next = { ...structuredClone(toSyncShoe(shoe)), revision: shoe.revision + 1, updatedAt: clock }
        rows.set(shoe.id, next)
        return { revision: next.revision, updatedAt: clock }
      }),
    deleteShoe: (id, revision) =>
      handle('DELETE', id, () => {
        const row = rows.get(id)
        if (!row || row.deletedAt !== undefined) return
        if (row.revision !== revision) throw conflict(row)
        clock += 10
        rows.set(id, { ...row, revision: row.revision + 1, updatedAt: clock, deletedAt: clock })
      }),
  }
  return {
    api,
    rows,
    log,
    /** 삭제 표시가 없는 슈의 판 결과. 예: { 'id': 'BPT' } */
    visible: () => [...rows.values()].filter((row) => row.deletedAt === undefined).map((row) => row.rounds.rounds.map((round) => round.w).join('')).sort(),
    interruptWith(next: typeof interrupt) {
      interrupt = next
    },
  }
}
