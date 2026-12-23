// 바뀐 슈 목록. 커서는 `<updatedAt>` 또는 `<updatedAt>_<슈 ID>`다.
import { toSyncShoe, parseRoundsJson } from '@scoreboard/core'
import { ApiError, json, route } from '../_lib/http.ts'
import { requireSession } from '../_lib/session.ts'

const PAGE = 50
const KEEP_DELETED_MS = 30 * 24 * 60 * 60_000
const CURSOR = /^(\d{1,15})(?:_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/i

interface Row {
  id: string
  title: string
  status: 'active' | 'closed'
  rounds_json: string
  revision: number
  started_at: number
  updated_at: number
  deleted_at: number | null
}

function toShoe(row: Row) {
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

export const onRequest = route({
  async GET({ request, env }) {
    const { userId } = await requireSession(env.DB, request)
    const cursor = new URL(request.url).searchParams.get('cursor')
    const match = cursor === null ? null : CURSOR.exec(cursor)
    if (cursor !== null && !match) throw new ApiError('INVALID_CURSOR')

    await env.DB.prepare('DELETE FROM shoes WHERE user_id = ? AND deleted_at <= ?')
      .bind(userId, Date.now() - KEEP_DELETED_MS)
      .run()
    const { results } = await env.DB.prepare(
      `SELECT id, title, status, rounds_json, revision, started_at, updated_at, deleted_at FROM shoes
       WHERE user_id = ? AND (updated_at, id) > (?, ?)
       ORDER BY updated_at, id LIMIT ?`,
    )
      // 다음 쪽이 있는지 알려고 하나 더 읽는다.
      .bind(userId, Number(match?.[1] ?? 0), match?.[2] ?? '', PAGE + 1)
      .all<Row>()

    const page = results.slice(0, PAGE)
    const last = page.at(-1)
    return json({
      shoes: page.map(toShoe),
      nextCursor: last ? `${last.updated_at}_${last.id}` : null,
      hasMore: results.length > PAGE,
    })
  },
})
