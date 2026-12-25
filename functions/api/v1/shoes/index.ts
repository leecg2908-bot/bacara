// 바뀐 슈 목록. 커서는 `<updatedAt>` 또는 `<updatedAt>_<슈 ID>`다.
import { requireSecret } from '../_lib/crypto.ts'
import { ApiError, json, route } from '../_lib/http.ts'
import { clientIp, enforceLimit, limits } from '../_lib/rateLimit.ts'
import { requireSession } from '../_lib/session.ts'
import { tryShoe, type ShoeRow } from '../_lib/shoeRow.ts'

const PAGE = 50
const KEEP_DELETED_MS = 30 * 24 * 60 * 60_000
const CURSOR = /^(\d{1,15})(?:_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/i

export const onRequest = route({
  async GET({ request, env }) {
    const secret = requireSecret(env)
    // 세션을 찾기 전에 IP부터 센다 (limits.syncPerIp 주석).
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.syncReadPerUser)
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
      .bind(userId, Number(match?.[1] ?? 0), match?.[2]?.toLowerCase() ?? '', PAGE + 1)
      .all<ShoeRow>()

    const page = results.slice(0, PAGE)
    const last = page.at(-1)
    return json({
      // 깨진 행 하나가 목록 전체를 500으로 만들지 않게 그 행만 건너뛴다. 커서는 지나가므로 다음 쪽이 같은 행에서 막히지 않는다.
      shoes: page.flatMap((row) => tryShoe(row) ?? []),
      nextCursor: last ? `${last.updated_at}_${last.id}` : null,
      hasMore: results.length > PAGE,
    })
  },
})
