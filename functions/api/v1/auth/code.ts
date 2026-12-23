// 로그인 코드 발송. 가입 여부를 조회하지 않으므로 응답이 같다.
import { generateCode, hmac, requireSecret } from '../_lib/crypto.ts'
import { createEmailSender } from '../_lib/email.ts'
import { ApiError, json, readObject, route } from '../_lib/http.ts'
import { LOGIN_BODY_BYTES, readEmail } from '../_lib/loginBody.ts'
import { clientIp, enforceLimit, limits } from '../_lib/rateLimit.ts'

const CODE_MS = 10 * 60_000
const DAY_MS = 24 * 60 * 60_000

export const onRequest = route({
  async POST({ request, env }) {
    const secret = requireSecret(env)
    const sender = createEmailSender(env)
    if (!sender) throw new ApiError('EMAIL_UNAVAILABLE')
    const email = readEmail((await readObject(request, LOGIN_BODY_BYTES, ['email'])).email)

    // IP를 먼저 본다. 막힌 IP가 남의 이메일 한도를 쓰지 못한다.
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.codeRequestPerIp)
    await enforceLimit(env.DB, secret, `email:${email}`, limits.codeRequestPerEmail)

    const now = Date.now()
    const id = crypto.randomUUID()
    const code = generateCode()
    const emailHash = await hmac(secret, `email:${email}`)
    const expiresAt = now + CODE_MS
    // 이메일마다 코드는 하나만 남긴다. 만료된 코드와 오래된 제한 기록도 이때 지운다.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_codes WHERE email_hash = ? OR expires_at <= ?').bind(emailHash, now),
      env.DB.prepare('DELETE FROM rate_limits WHERE window_started_at <= ?').bind(now - DAY_MS),
      env.DB.prepare(
        'INSERT INTO login_codes (id, email_hash, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(id, emailHash, await hmac(secret, `code:${id}:${code}`), expiresAt, now),
    ])

    try {
      await sender.send({ to: email, code, expiresAt })
    } catch {
      await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(id).run()
      throw new ApiError('EMAIL_UNAVAILABLE')
    }
    return json({ expiresAt })
  },
})
