// 고정 창 방식. 한 문장으로 세고 읽으므로 동시 요청도 한도를 넘지 못한다.
import { hmac } from './crypto.ts'
import type { Database } from './db.ts'
import { ApiError } from './http.ts'

const MINUTE = 60_000

export const limits = {
  codeRequestPerEmail: { bucket: 'code-request', max: 5, windowMs: 60 * MINUTE },
  codeRequestPerIp: { bucket: 'code-request', max: 20, windowMs: 60 * MINUTE },
  codeVerifyPerEmail: { bucket: 'code-verify', max: 10, windowMs: 15 * MINUTE },
  codeVerifyPerIp: { bucket: 'code-verify', max: 30, windowMs: 15 * MINUTE },
  syncWritePerUser: { bucket: 'sync-write', max: 120, windowMs: MINUTE },
} as const

/** subject는 `ip:...`, `email:...`, `user:...`. 원문은 저장하지 않는다. */
export async function enforceLimit(
  db: Database,
  secret: string,
  subject: string,
  { bucket, max, windowMs }: (typeof limits)[keyof typeof limits],
): Promise<void> {
  const now = Date.now()
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (subject_hash, bucket, window_started_at, request_count) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT (subject_hash, bucket) DO UPDATE SET
         window_started_at = CASE WHEN window_started_at <= ?4 THEN ?3 ELSE window_started_at END,
         request_count = CASE WHEN window_started_at <= ?4 THEN 1 ELSE min(request_count, ?5) + 1 END
       RETURNING window_started_at, request_count`,
    )
    .bind(await hmac(secret, subject), bucket, now, now - windowMs, max)
    .first<{ window_started_at: number; request_count: number }>()

  if (row!.request_count > max) {
    const retryAfter = Math.max(1, Math.ceil((row!.window_started_at + windowMs - now) / 1000))
    throw new ApiError('RATE_LIMITED', {}, { 'retry-after': String(retryAfter) })
  }
}

/** Cloudflare가 붙이는 값만 믿는다. 없으면 모두 한 묶음으로 센다. */
export const clientIp = (request: Request) => request.headers.get('cf-connecting-ip') ?? 'unknown'
