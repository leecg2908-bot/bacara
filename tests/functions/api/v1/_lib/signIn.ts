import { createSession } from '../../../../../functions/api/v1/_lib/session.ts'
import type { Database } from '../../../../../functions/api/v1/_lib/db.ts'

/** 로그인 절차를 건너뛰고 사용자와 세션을 만든다. */
export async function signIn(db: Database, email: string) {
  const id = crypto.randomUUID()
  await db
    .prepare('INSERT INTO users (id, email, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (email) DO NOTHING')
    .bind(id, email, 1, 1)
    .run()
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>()
  const token = await createSession(db, user!.id, Date.now())
  return { userId: user!.id, cookie: `__Host-session=${token}` }
}
