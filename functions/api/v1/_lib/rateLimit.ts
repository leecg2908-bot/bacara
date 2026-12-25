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
  syncReadPerUser: { bucket: 'sync-read', max: 300, windowMs: MINUTE },
  /**
   * 동기화 API를 세션 확인 전에 IP로 센다. 가짜 세션 대량 요청이 세션 DB 조회 비용을 무한정 일으키지 못한다.
   * 요청마다 D1 쓰기가 1회 늘지만 감수하기로 했다. 600은 사용자 상한을 다 쓰는 기기(읽기 300+쓰기 120)가
   * 같은 IP에 있어도 걸리지 않고, 보통 기기는 분당 몇 번이라 한 IP의 수십 대도 넉넉한 수준이다.
   */
  syncPerIp: { bucket: 'sync-ip', max: 600, windowMs: MINUTE },
  /** 영상 분석은 요청마다 외부 모델을 부르므로 동기화보다 좁게 센다. */
  decisionPerUser: { bucket: 'predict', max: 30, windowMs: MINUTE },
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

/**
 * 요청 제한에서 한 사람으로 볼 주소. Cloudflare가 붙이는 값만 믿는다. 없으면 모두 한 묶음으로 센다.
 * IPv6는 한 사람이 앞 64비트가 같은 주소를 모두 쓸 수 있으므로 그 앞부분만 본다.
 */
export function clientIp(request: Request): string {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!ip.includes(':')) return ip
  // IPv4를 IPv6로 적은 주소(::ffff:203.0.113.7 또는 ::ffff:cb00:7107)
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
  const [left = [], right = []] = ip.split('::').map((part) => part.split(':').filter(Boolean))
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  const parsed = groups.map((group) => Number.parseInt(group, 16))
  if (
    parsed.length === 8 &&
    parsed.every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffff) &&
    parsed.slice(0, 5).every((value) => value === 0) &&
    parsed[5] === 0xffff
  ) {
    const [hi = 0, lo = 0] = [parsed[6], parsed[7]]
    return [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.')
  }
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(':')
}
