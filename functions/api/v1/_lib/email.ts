// 메일 서비스는 아직 정하지 않았다 (06-tasks.md H-05). 정하면 EmailSender 구현을 추가한다.
import type { Env } from './db.ts'

export interface LoginCodeMail {
  to: string
  code: string
  expiresAt: number
}

export interface EmailSender {
  send(mail: LoginCodeMail): Promise<void>
}

/** 개발용 발송기는 이 컴퓨터의 메일함으로만 보낸다. 쓸 수 있는 발송기가 없으면 null. */
export function createEmailSender(env: Pick<Env, 'DEV_MAILBOX_URL'>): EmailSender | null {
  let url: URL
  try {
    url = new URL(env.DEV_MAILBOX_URL ?? '')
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
