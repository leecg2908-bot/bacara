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

export function toShoe(row: ShoeRow): SyncShoe {
  const rounds = parseRoundsJson(row.rounds_json)
  if (!rounds.ok) throw new Error('stored rounds are invalid')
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
