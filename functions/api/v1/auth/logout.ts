// 현재 기기 또는 모든 기기에서 로그아웃
import { ApiError, noContent, readObject, route } from '../_lib/http.ts'
import { LOGIN_BODY_BYTES } from '../_lib/loginBody.ts'
import { clearedCookie, deleteSession, requireSession } from '../_lib/session.ts'

export const onRequest = route({
  async POST({ request, env }) {
    const { userId, client } = await requireSession(env.DB, request)
    const { all = false } = await readObject(request, LOGIN_BODY_BYTES, ['all'])
    if (typeof all !== 'boolean') throw new ApiError('INVALID_REQUEST')

    if (all) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
    else await deleteSession(env.DB, request)
    return noContent(client === 'android' ? {} : { 'set-cookie': clearedCookie })
  },
})
