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
    // 만료된 코드와 오래된 제한 기록을 지운다. 이메일의 남은 유효 코드는 새 코드의 발송이 확인된 뒤에 지운다.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_codes WHERE expires_at <= ?').bind(now),
      env.DB.prepare('DELETE FROM rate_limits WHERE window_started_at <= ?').bind(now - DAY_MS),
      env.DB.prepare(
        'INSERT INTO login_codes (id, email_hash, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(id, emailHash, await hmac(secret, `code:${id}:${code}`), expiresAt, now),
    ])

    try {
      await sender.send({ to: email, code, expiresAt })
    } catch {
      // 발송하지 못한 새 코드만 지운다. 사용자가 이미 받은 코드는 남아 있어 그것으로 로그인할 수 있다.
      await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(id).run()
      throw new ApiError('EMAIL_UNAVAILABLE')
    }
    // 발송이 확인됐으니 이전 코드를 지운다. 그사이 잠깐 유효 코드가 둘이지만 시도 5회 제한은 행마다 따로다.
    await env.DB.prepare('DELETE FROM login_codes WHERE email_hash = ? AND id <> ?').bind(emailHash, id).run()
    return json({ expiresAt })
  },
})
