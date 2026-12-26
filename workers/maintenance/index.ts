// 기한이 지난 서버 데이터를 한 시간마다 지우는 예약 Worker (DB 설계 7장).
// Pages Functions에는 예약 실행이 없어 따로 배포한다. API도 관련 요청이 올 때 지우지만, 아무도 접속하지 않으면 기한을 넘겨 남는다.

/** D1 중 여기서 쓰는 부분. 루트 타입 검사에는 workers-types가 없다. */
interface Statement {
  bind(...values: unknown[]): Statement
}
interface Database {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<unknown>
}

const DAY_MS = 24 * 60 * 60_000
/** functions/api/v1/shoes/index.ts의 KEEP_DELETED_MS와 같아야 한다. 짧으면 다른 기기가 지운 것을 모른다. */
const KEEP_DELETED_SHOES_MS = 30 * DAY_MS
/** functions/api/v1/auth/code.ts가 지우는 기한과 같다. 가장 긴 요청 제한 창(1시간)보다 길다. */
const KEEP_RATE_LIMITS_MS = DAY_MS

const worker = {
  /** 실패하면 그대로 던진다. Cloudflare의 Cron 실행 기록에 실패로 남고, 다음 시간에 다시 지운다. */
  async scheduled({ scheduledTime: now }: { scheduledTime: number }, { DB }: { DB: Database }): Promise<void> {
    await DB.batch([
      DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      DB.prepare('DELETE FROM login_codes WHERE expires_at <= ?').bind(now),
      DB.prepare('DELETE FROM rate_limits WHERE window_started_at <= ?').bind(now - KEEP_RATE_LIMITS_MS),
      DB.prepare('DELETE FROM shoes WHERE deleted_at <= ?').bind(now - KEEP_DELETED_SHOES_MS),
    ])
    console.log('cleanup done')
  },
}

// Workers는 처리기를 default export로 찾는다.
// eslint-disable-next-line no-restricted-syntax
export default worker
