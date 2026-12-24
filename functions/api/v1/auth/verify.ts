// 코드 확인과 세션 생성
import { describeAccount } from '../_lib/account.ts'
import { hmac, requireSecret, timingSafeEqual } from '../_lib/crypto.ts'
import { ApiError, json, readObject, route } from '../_lib/http.ts'
import { LOGIN_BODY_BYTES, readEmail } from '../_lib/loginBody.ts'
import { clientIp, enforceLimit, limits } from '../_lib/rateLimit.ts'
import { createSession, deleteSession, sessionCookie } from '../_lib/session.ts'

const MAX_ATTEMPTS = 5
const unavailable = () => new ApiError('CODE_UNAVAILABLE', { attemptsRemaining: 0 })

export const onRequest = route({
  async POST({ request, env }) {
    const secret = requireSecret(env)
    const body = await readObject(request, LOGIN_BODY_BYTES, ['email', 'code'])
    const email = readEmail(body.email)
    const { code } = body
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new ApiError('INVALID_REQUEST')

    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.codeVerifyPerIp)
    await enforceLimit(env.DB, secret, `email:${email}`, limits.codeVerifyPerEmail)

    // 비교하기 전에 시도 횟수를 한 문장으로 올린다. 동시에 와도 5번까지만 비교한다.
    const now = Date.now()
    const issued = await env.DB.prepare(
      `UPDATE login_codes SET attempts = attempts + 1
       WHERE id = (SELECT id FROM login_codes WHERE email_hash = ?1 ORDER BY created_at DESC, id DESC LIMIT 1)
         AND consumed_at IS NULL AND expires_at > ?2 AND attempts < ?3
       RETURNING id, code_hash, attempts`,
    )
      .bind(await hmac(secret, `email:${email}`), now, MAX_ATTEMPTS)
      .first<{ id: string; code_hash: string; attempts: number }>()
    if (!issued) throw unavailable()
    if (!timingSafeEqual(await hmac(secret, `code:${issued.id}:${code}`), issued.code_hash)) {
      throw new ApiError('INVALID_CODE', { attemptsRemaining: MAX_ATTEMPTS - issued.attempts })
    }
    // 맞는 코드가 동시에 와도 한 요청만 소비에 성공한다.
    const consumed = await env.DB.prepare(
      'UPDATE login_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL RETURNING id',
    )
      .bind(now, issued.id)
      .first()
    if (!consumed) throw unavailable()

    await env.DB.prepare(
      'INSERT INTO users (id, email, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (email) DO NOTHING',
    )
      .bind(crypto.randomUUID(), email, now, now)
      .run()
    const user = (await env.DB.prepare('SELECT id, locale FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string; locale: string }>())!

    await deleteSession(env.DB, request)
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run()
    const client = request.headers.get('x-scoreboard-client') === 'android' ? 'android' : 'web'
    const token = await createSession(env.DB, user.id, now, client)

    return json(await describeAccount(env, { ...user, email }), {
      headers: client === 'android' ? { 'x-session-token': token } : { 'set-cookie': sessionCookie(token) },
    })
  },
})
