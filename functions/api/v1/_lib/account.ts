import { hmac, requireSecret } from './crypto.ts'
import type { Database, Env } from './db.ts'

/** 이용 권한 행이 없거나 기한이 지났으면 free */
async function readPlan(db: Database, userId: string): Promise<'free' | 'pro'> {
  const row = await db
    .prepare('SELECT plan FROM entitlements WHERE user_id = ? AND (valid_until IS NULL OR valid_until > ?)')
    .bind(userId, Date.now())
    .first<{ plan: 'free' | 'pro' }>()
  return row?.plan ?? 'free'
}

/**
 * 앱에 알리는 계정. 앱은 id로 지난번과 같은 서버 기록을 보고 있는지 견준다.
 * 계정을 지우고 같은 이메일로 다시 만들었거나, 서버를 되돌린 뒤 AUTH_SECRET을 바꿨으면 달라진다.
 */
export const describeAccount = async (env: Env, user: { id: string; email: string; locale: string }) => ({
  id: await hmac(requireSecret(env), `account:${user.id}`),
  email: user.email,
  locale: user.locale,
  plan: await readPlan(env.DB, user.id),
})
