// 모든 API가 거치는 곳: 메서드, Origin, 본문 검사와 공통 오류 형식 (TRD 7~8장).
import type { Env } from './db.ts'

export interface Context {
  request: Request
  env: Env
  params: Record<string, string | string[]>
}

export type Handler = (context: Context) => Promise<Response>

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

const errors = {
  INVALID_REQUEST: [400, '요청 형식이 올바르지 않습니다.'],
  INVALID_JSON: [400, '본문이 JSON이 아닙니다.'],
  INVALID_SHOE: [400, '슈 형식이 올바르지 않습니다.'],
  INVALID_CURSOR: [400, '커서 형식이 올바르지 않습니다.'],
  INVALID_CODE: [400, '코드가 맞지 않습니다.'],
  CODE_UNAVAILABLE: [400, '쓸 수 있는 코드가 없습니다. 새 코드를 받으세요.'],
  UNAUTHENTICATED: [401, '로그인이 필요합니다.'],
  FORBIDDEN_ORIGIN: [403, '허용하지 않는 출처의 요청입니다.'],
  SHOE_LIMIT: [403, '저장할 수 있는 슈의 수를 넘었습니다.'],
  METHOD_NOT_ALLOWED: [405, '허용하지 않는 메서드입니다.'],
  REVISION_CONFLICT: [409, '서버의 기록이 바뀌었습니다.'],
  PAYLOAD_TOO_LARGE: [413, '본문이 너무 큽니다.'],
  UNSUPPORTED_MEDIA_TYPE: [415, 'Content-Type은 application/json이어야 합니다.'],
  RATE_LIMITED: [429, '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.'],
  INTERNAL: [500, '서버에서 오류가 났습니다.'],
  EMAIL_UNAVAILABLE: [503, '지금은 메일을 보낼 수 없습니다.'],
  DECISION_UNAVAILABLE: [502, '지금은 영상 분석을 받을 수 없습니다.'],
  NOT_CONFIGURED: [503, '서버 설정이 끝나지 않았습니다.'],
} as const

export type ErrorCode = keyof typeof errors

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly details: Record<string, unknown>
  readonly headers: Record<string, string>

  constructor(code: ErrorCode, details: Record<string, unknown> = {}, extraHeaders: Record<string, string> = {}) {
    super(code)
    this.code = code
    this.details = details
    this.headers = extraHeaders
  }
}

export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, { status: init.status ?? 200, headers: { ...headers, ...init.headers } })
}

export function noContent(extra: Record<string, string> = {}): Response {
  return new Response(null, { status: 204, headers: { ...headers, ...extra } })
}

function errorResponse(error: ApiError): Response {
  const [status, message] = errors[error.code]
  return json({ error: { code: error.code, message, ...error.details } }, { status, headers: error.headers })
}

/** 적지 않은 메서드는 405. GET이 아니면 Origin이 이 서버와 같아야 한다. CORS는 열지 않는다. */
export function route(methods: Partial<Record<'GET' | 'POST' | 'PUT' | 'DELETE', Handler>>): Handler {
  return async (context) => {
    const { request } = context
    try {
      const handler = Object.hasOwn(methods, request.method)
        ? methods[request.method as keyof typeof methods]
        : undefined
      if (!handler) throw new ApiError('METHOD_NOT_ALLOWED', {}, { allow: Object.keys(methods).join(', ') })
      if (request.method !== 'GET' && request.headers.get('origin') !== new URL(request.url).origin) {
        throw new ApiError('FORBIDDEN_ORIGIN')
      }
      return await handler(context)
    } catch (error) {
      const known = error instanceof ApiError
      const response = errorResponse(known ? error : new ApiError('INTERNAL'))
      // 운영자가 알아야 하는 서버 쪽 실패(메일 발송 실패 등)와 요청 제한만 남긴다. 오류 문구에는 입력이나 SQL이 섞일 수 있어 종류만 적는다.
      if (response.status >= 500 || response.status === 429) {
        console.error('api error', request.method, known ? error.code : error instanceof Error ? error.name : typeof error)
      }
      return response
    }
  }
}

/** 크기를 넘으면 끝까지 읽지 않고 거절한다. */
async function readText(request: Request, maxBytes: number): Promise<string> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new ApiError('PAYLOAD_TOO_LARGE')
    }
    text += decoder.decode(value, { stream: true })
  }
}

/** JSON 객체 본문만 받는다. keys를 주면 그 밖의 키는 거절한다. */
export async function readObject(
  request: Request,
  maxBytes: number,
  keys?: readonly string[],
): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/json') throw new ApiError('UNSUPPORTED_MEDIA_TYPE')

  const text = await readText(request, maxBytes)
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new ApiError('INVALID_JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('INVALID_REQUEST')
  if (keys && !Object.keys(body).every((key) => keys.includes(key))) throw new ApiError('INVALID_REQUEST')
  return body as Record<string, unknown>
}
