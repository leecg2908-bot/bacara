// 계정 조회와 삭제
import { describeAccount } from './_lib/account.ts'
import { hmac, requireSecret } from './_lib/crypto.ts'
import { json, noContent, route } from './_lib/http.ts'
import { clientIp, enforceLimit, limits } from './_lib/rateLimit.ts'
import { clearedCookie, requireSession } from './_lib/session.ts'

export const onRequest = route({
  async GET({ request, env }) {
    const secret = requireSecret(env)
    // 세션을 찾기 전에 IP부터 센다 (limits.syncPerIp 주석).
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId, email, locale } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.syncReadPerUser)
    return json(await describeAccount(env, { id: userId, email, locale }))
  },

  async DELETE({ request, env }) {
    const secret = requireSecret(env)
    // 세션을 찾기 전에 IP부터 센다 (limits.syncPerIp 주석).
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId, email, client } = await requireSession(env.DB, request)
    const emailHash = await hmac(secret, `email:${email}`)
    // 세션, 슈, 이용 권한은 users의 ON DELETE CASCADE로 지워진다.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
      env.DB.prepare('DELETE FROM login_codes WHERE email_hash = ?').bind(emailHash),
    ])
    return noContent(client === 'android' ? {} : { 'set-cookie': clearedCookie })
  },
})
