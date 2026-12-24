// 웹·안드로이드 세션. 웹은 __Host- 쿠키, 안드로이드 앱은 네이티브 Keystore가 보관하는 Bearer 토큰을 쓰고 DB에는 해시만 둔다.
import { generateToken, sha256 } from './crypto.ts'
import type { Database } from './db.ts'
import { ApiError } from './http.ts'

export type SessionClient = 'web' | 'android'

const SESSION_SECONDS = 30 * 24 * 60 * 60
// __Host- 접두사는 Secure, Path=/, Domain 없음을 브라우저가 강제한다.
const COOKIE = '__Host-session'
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Lax'

export const sessionCookie = (token: string) => `${COOKIE}=${token}; Max-Age=${SESSION_SECONDS}; ${attributes}`
export const clearedCookie = `${COOKIE}=; Max-Age=0; ${attributes}`

function readCredentials(request: Request): { token: string; client: SessionClient } | null {
  const auth = request.headers.get('authorization')
  if (auth !== null) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(auth.trim())
    return match ? { token: match[1]!, client: 'android' } : null
  }
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=')
    if (name === COOKIE) return value && TOKEN_PATTERN.test(value) ? { token: value, client: 'web' } : null
  }
  return null
}

export async function createSession(
  db: Database,
  userId: string,
  now: number,
  client: SessionClient = 'web',
): Promise<string> {
  const token = generateToken()
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, client, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), userId, client, now + SESSION_SECONDS * 1000, now)
    .run()
  return token
}

export async function deleteSession(db: Database, request: Request): Promise<void> {
  const credentials = readCredentials(request)
  if (credentials) {
    await db
      .prepare('DELETE FROM sessions WHERE token_hash = ? AND client = ?')
      .bind(await sha256(credentials.token), credentials.client)
      .run()
  }
}

export interface Session {
  userId: string
  email: string
  locale: string
  client: SessionClient
  /** 저장한 슈의 수. 삭제 표시한 슈도 지울 때까지 센다. */
  shoeCount: number
}

export async function requireSession(db: Database, request: Request): Promise<Session> {
  const credentials = readCredentials(request)
  const session =
    credentials &&
    (await db
      .prepare(
        `SELECT users.id AS userId, users.email, users.locale, sessions.client, users.shoe_count AS shoeCount FROM sessions
         JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.client = ? AND sessions.expires_at > ?`,
      )
      .bind(await sha256(credentials.token), credentials.client, Date.now())
      .first<Session>())
  if (!session) throw new ApiError('UNAUTHENTICATED')
  return session
}
