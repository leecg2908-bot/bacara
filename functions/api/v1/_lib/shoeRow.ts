import { parseRoundsJson, toSyncShoe } from '@scoreboard/core'
import type { SyncShoe } from '@scoreboard/core'

export interface ShoeRow {
  id: string
  title: string
  status: 'active' | 'closed'
  rounds_json: string
  revision: number
  started_at: number
  updated_at: number
  deleted_at: number | null
}

/** 마이그레이션 실수나 수동 수정으로 깨진 행이면 null. 목록은 이 행만 건너뛰어 계정 전체의 동기화를 막지 않는다. */
export function tryShoe(row: ShoeRow): SyncShoe | null {
  const rounds = parseRoundsJson(row.rounds_json)
  if (!rounds.ok) return null
  return toSyncShoe({
    id: row.id,
    title: row.title,
    status: row.status,
    rounds: rounds.value,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    revision: row.revision,
    schemaVersion: 1,
    ...(row.deleted_at !== null && { deletedAt: row.deleted_at }),
  })
}
