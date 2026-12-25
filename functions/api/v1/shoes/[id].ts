// 슈 저장과 삭제 표시. 모든 쿼리에 user_id를 넣으므로 남의 슈는 없는 슈와 같다.
import { decodeSyncShoe, encodeRounds } from '@scoreboard/core'
import { requireSecret } from '../_lib/crypto.ts'
import { ApiError, json, noContent, readObject, route, type Context } from '../_lib/http.ts'
import { clientIp, enforceLimit, limits } from '../_lib/rateLimit.ts'
import { requireSession } from '../_lib/session.ts'
import { tryShoe, type ShoeRow } from '../_lib/shoeRow.ts'

const SHOE_BODY_BYTES = 128 * 1024
/** 하루 10슈씩 2년 반을 넘게 남길 수 있다. 한 계정이 모두가 함께 쓰는 저장 공간을 채우지 못하게 한다. */
const MAX_SHOES = 10_000

async function writer({ request, env, params }: Context) {
  const secret = requireSecret(env)
  // 세션을 찾기 전에 IP부터 센다 (limits.syncPerIp 주석).
  await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
  const { userId, shoeCount } = await requireSession(env.DB, request)
  await enforceLimit(env.DB, secret, `user:${userId}`, limits.syncWritePerUser)
  return { userId, shoeCount, id: String(params.id).toLowerCase() }
}

export const onRequest = route({
  async PUT(context) {
    const { userId, shoeCount, id } = await writer(context)
    const { request, env } = context
    const decoded = decodeSyncShoe(await readObject(request, SHOE_BODY_BYTES))
    // 삭제 표시는 DELETE로만 한다.
    if (!decoded.ok || decoded.value.id !== id || decoded.value.deletedAt !== undefined) {
      throw new ApiError('INVALID_SHOE')
    }
    const { title, status, rounds, startedAt, revision, schemaVersion } = decoded.value
    if (revision === 0 && shoeCount >= MAX_SHOES) throw new ApiError('SHOE_LIMIT')
    const roundsJson = JSON.stringify(encodeRounds(rounds))
    const updatedAt = Date.now()

    // revision 비교와 쓰기를 한 문장으로 한다. 바뀐 행이 없으면 충돌이다.
    const statement =
      revision === 0
        ? env.DB.prepare(
            `INSERT INTO shoes (user_id, id, title, status, rounds_json, round_count, schema_version,
                                revision, started_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT (user_id, id) DO NOTHING RETURNING revision`,
          ).bind(userId, id, title, status, roundsJson, rounds.length, schemaVersion, startedAt, updatedAt)
        : env.DB.prepare(
            `UPDATE shoes SET title = ?, status = ?, rounds_json = ?, round_count = ?,
               revision = revision + 1, updated_at = ?
             WHERE user_id = ? AND id = ? AND revision = ? AND deleted_at IS NULL RETURNING revision`,
          ).bind(title, status, roundsJson, rounds.length, updatedAt, userId, id, revision)
    const saved = await statement.first<{ revision: number }>()
    if (!saved) {
      const current = await env.DB.prepare(
        `SELECT id, title, status, rounds_json, revision, started_at, updated_at, deleted_at
         FROM shoes WHERE user_id = ? AND id = ?`,
      )
        .bind(userId, id)
        .first<ShoeRow>()
      // 깨진 행이면 슈 없이 충돌만 알린다. 클라이언트는 받은 슈가 없으면 그 슈를 동기화에서 떼어 낸다.
      const shoe = current && tryShoe(current)
      throw new ApiError('REVISION_CONFLICT', shoe ? { shoe } : {})
    }
    return json({ revision: saved.revision, updatedAt })
  },

  async DELETE(context) {
    const { userId, id } = await writer(context)
    const { request, env } = context
    const revision = new URL(request.url).searchParams.get('revision') ?? ''
    if (!/^\d{1,15}$/.test(revision)) throw new ApiError('INVALID_REQUEST')

    const now = Date.now()
    const deleted = await env.DB.prepare(
      `UPDATE shoes SET deleted_at = ?1, updated_at = ?1, revision = revision + 1
       WHERE user_id = ?2 AND id = ?3 AND revision = ?4 AND deleted_at IS NULL RETURNING revision`,
    )
      .bind(now, userId, id, Number(revision))
      .first()
    if (deleted) return noContent()

    // 이미 지웠거나 내 슈에 없으면 성공이다.
    const live = await env.DB.prepare(
      `SELECT id, title, status, rounds_json, revision, started_at, updated_at, deleted_at
       FROM shoes WHERE user_id = ? AND id = ? AND deleted_at IS NULL`,
    )
      .bind(userId, id)
      .first<ShoeRow>()
    if (live) {
      const shoe = tryShoe(live)
      throw new ApiError('REVISION_CONFLICT', shoe ? { shoe } : {})
    }
    return noContent()
  },
})
