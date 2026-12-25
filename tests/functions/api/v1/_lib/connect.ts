// 앱의 fetch를 진짜 API 처리기와 로컬 D1에 바로 잇는다. 쿠키는 브라우저처럼 기기마다 따로 둔다.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { onRequest as code } from '../../../../../functions/api/v1/auth/code.ts'
import { onRequest as logout } from '../../../../../functions/api/v1/auth/logout.ts'
import { onRequest as verify } from '../../../../../functions/api/v1/auth/verify.ts'
import { onRequest as me } from '../../../../../functions/api/v1/me.ts'
import { onRequest as decision } from '../../../../../functions/api/v1/decision.ts'
import { onRequest as shoe } from '../../../../../functions/api/v1/shoes/[id].ts'
import { onRequest as shoes } from '../../../../../functions/api/v1/shoes/index.ts'
import { call, SECRET } from './helpers.ts'
import type { CallOptions, TestEnv } from './helpers.ts'

export const routes = { '/auth/code': code, '/auth/verify': verify, '/auth/logout': logout, '/me': me, '/decision': decision, '/shoes': shoes, '/shoes/:id': shoe }

export function request(env: TestEnv, method: string, path: string, options: CallOptions = {}) {
  const pathname = path.split('?')[0]!
  const id = /^\/shoes\/(.+)$/.exec(pathname)?.[1]
  const handler = id ? shoe : routes[pathname as keyof typeof routes]
  return call(handler, env, { ...options, method, url: `/api/v1${path}`, ...(id && { params: { id } }) })
}

/** 로그인 코드를 받는 메일함 */
export async function openMailbox() {
  const codes = new Map<string, string>()
  const server = createServer((incoming, response) => {
    let body = ''
    incoming.on('data', (chunk) => (body += chunk))
    incoming.on('end', () => {
      const mail = JSON.parse(body) as { to: string; code: string }
      codes.set(mail.to, mail.code)
      response.writeHead(204).end()
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, codes, close: () => server.close() }
}

/** 기기 하나. 앱에 넣을 fetch와 보낸 요청의 기록 */
export function createDevice(db: TestEnv['DB'], mailboxUrl: string) {
  const env: TestEnv = { DB: db, AUTH_SECRET: SECRET, DEV_MAILBOX_URL: mailboxUrl }
  const log: string[] = []
  let cookie = ''
  const send: typeof fetch = async (input, init = {}) => {
    const path = String(input).replace('/api/v1', '')
    const method = init.method ?? 'GET'
    const response = await request(env, method, path, { cookie, ...(typeof init.body === 'string' && { raw: init.body }) })
    const set = response.headers.get('set-cookie')
    if (set) cookie = set.includes('Max-Age=0') ? '' : set.split(';')[0]!
    log.push(`${method} ${path.replace(/[0-9a-f-]{36}/, ':id').split('?')[0]} ${response.status}`)
    return response
  }
  return { fetch: send, log, clearCookies: () => (cookie = '') }
}
