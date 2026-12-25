// D1 중 여기서 쓰는 부분만 적는다. 루트 타입 검사에는 workers-types가 없다.
export interface Statement {
  bind(...values: unknown[]): Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}

export interface Database {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<unknown>
}

export interface Env {
  DB: Database
  AUTH_SECRET?: string
  DEV_MAILBOX_URL?: string
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
  GCP_PROJECT_ID?: string
  GCP_CLIENT_EMAIL?: string
  /** 서비스 계정 PKCS#8 PEM. 개행은 \n 두 글자로 적어도 된다. */
  GCP_PRIVATE_KEY?: string
}
