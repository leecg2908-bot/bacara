// 웹 세션. 쿠키에는 무작위 토큰, DB에는 그 해시만 둔다.
import { generateToken, sha256 } from './crypto.ts'
import type { Database } from './db.ts'
import { ApiError } from './http.ts'

const SESSION_SECONDS = 30 * 24 * 60 * 60
// __Host- 접두사는 Secure, Path=/, Domain 없음을 브라우저가 강제한다.
const COOKIE = '__Host-session'
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Lax'

export const sessionCookie = (token: string) => `${COOKIE}=${token}; Max-Age=${SESSION_SECONDS}; ${attributes}`
export const clearedCookie = `${COOKIE}=; Max-Age=0; ${attributes}`

function readToken(request: Request): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=')
    if (name === COOKIE) return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
  }
  return null
}

export async function createSession(db: Database, userId: string, now: number): Promise<string> {
  const token = generateToken()
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, client, expires_at, created_at) VALUES (?, ?, 'web', ?, ?)")
    .bind(await sha256(token), userId, now + SESSION_SECONDS * 1000, now)
    .run()
  return token
}

export async function deleteSession(db: Database, request: Request): Promise<void> {
  const token = readToken(request)
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
}

export interface Session {
  userId: string
  email: string
  locale: string
  /** 저장한 슈의 수. 삭제 표시한 슈도 지울 때까지 센다. */
  shoeCount: number
}

export async function requireSession(db: Database, request: Request): Promise<Session> {
  const token = readToken(request)
  const session =
    token &&
    (await db
      .prepare(
        `SELECT users.id AS userId, users.email, users.locale, users.shoe_count AS shoeCount FROM sessions
         JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.client = 'web' AND sessions.expires_at > ?`,
      )
      .bind(await sha256(token), Date.now())
      .first<Session>())
  if (!session) throw new ApiError('UNAUTHENTICATED')
  return session
}
