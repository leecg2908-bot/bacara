import type { Database } from './db.ts'

/** 이용 권한 행이 없거나 기한이 지났으면 free */
export async function readPlan(db: Database, userId: string): Promise<'free' | 'pro'> {
  const row = await db
    .prepare('SELECT plan FROM entitlements WHERE user_id = ? AND (valid_until IS NULL OR valid_until > ?)')
    .bind(userId, Date.now())
    .first<{ plan: 'free' | 'pro' }>()
  return row?.plan ?? 'free'
}
