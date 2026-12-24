// 로그인 코드 메일 발송기. 개발에서는 로컬 메일함으로, 배포에서는 Resend HTTP API로 보낸다.
import type { Env } from './db.ts'
import { readEmail } from './loginBody.ts'

export interface LoginCodeMail {
  to: string
  code: string
  expiresAt: number
}

export interface EmailSender {
  send(mail: LoginCodeMail): Promise<void>
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const DISPLAY_NAME = /^[A-Za-z0-9가-힣 ._-]{1,60}$/

/**
 * 발신 주소(`noreply@example.com` 또는 `Display Name <noreply@example.com>`)를 검증하고 정규화한다.
 * 개행, 쉼표, 세미콜론, 따옴표, 다중 꺾쇠가 있으면 null을 돌려준다.
 */
export function parseSenderAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || /[\r\n,;"]/.test(trimmed)) return null
  const match = /^([^<>]+)<([^<>]+)>$/.exec(trimmed)
  try {
    if (!match) return readEmail(trimmed)
    const name = match[1]!.trim()
    if (!DISPLAY_NAME.test(name)) return null
    return `${name} <${readEmail(match[2])}>`
  } catch {
    return null
  }
}

function createDevMailboxSender(rawUrl: string | undefined): EmailSender | null {
  let url: URL
  try {
    url = new URL(rawUrl ?? '')
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname)) return null

  return {
    async send(mail) {
      const response = await fetch(url.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mail),
        // 다른 호스트로 코드가 넘어가지 않게 따라가지 않는다.
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error('mailbox rejected')
    },
  }
}

function createResendSender(rawKey: string | undefined, rawFrom: string | undefined): EmailSender | null {
  const apiKey = typeof rawKey === 'string' ? rawKey.trim() : ''
  const from = parseSenderAddress(rawFrom)
  if (apiKey.length < 16 || /\s/.test(apiKey) || !from) return null

  return {
    async send({ to, code, expiresAt }) {
      const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000))
      const response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: `[스코어보드] 로그인 코드 ${code} / Login code`,
          text: [
            `로그인 코드: ${code}`,
            `유효 시간: ${minutes}분`,
            '본인이 요청하지 않았다면 이 메일을 무시하세요.',
            '',
            `Login code: ${code}`,
            `Expires in: ${minutes} minutes`,
            'If you did not request this code, ignore this email.',
          ].join('\n'),
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error('resend rejected')
    },
  }
}

/** 로컬 개발용 발송기가 있으면 우선 쓰고, 없으면 Resend 발송기를 쓴다. 둘 다 없으면 null. */
export function createEmailSender(
  env: Pick<Env, 'DEV_MAILBOX_URL' | 'RESEND_API_KEY' | 'EMAIL_FROM'>,
): EmailSender | null {
  return createDevMailboxSender(env.DEV_MAILBOX_URL) ?? createResendSender(env.RESEND_API_KEY, env.EMAIL_FROM)
}
