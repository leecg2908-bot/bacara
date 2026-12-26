// 판 영상 클립을 Gemini Decision 2(Vertex AI Decisions API)로 보내 카드를 읽는 프록시 (설계 docs/planning/09-prediction-design.md).
// 서비스 계정 키는 서버에만 두고, 모델의 답은 카드 룰로 검증하고 신뢰도로 걸러서 내보낸다.
import { buildHandQuestions, DECISION_MODEL, DECISIONS_ENDPOINT, gateRecognition, parseHandAnswers } from '@scoreboard/core'
import { requireSecret } from './_lib/crypto.ts'
import { getAccessToken, hasGcpConfig } from './_lib/gcpAuth.ts'
import { ApiError, json, readObject, route } from './_lib/http.ts'
import { clientIp, enforceLimit, limits } from './_lib/rateLimit.ts'
import { requireSession } from './_lib/session.ts'

/** 요청 본문 상한. base64로 약 26MB 클립까지 받는다. */
const MAX_BODY_BYTES = 36 * 1024 * 1024
/**
 * 실행 공간(isolate) 하나가 함께 다루는 본문의 합. 메모리 128MB를 동시에 온 요청이 나눠 쓰는데,
 * 요청마다 답을 기다리는 동안 본문만큼, 본문을 읽을 때 한 벌을 더 든다. 가장 큰 요청 둘까지다.
 */
const MAX_HELD_BYTES = 2 * MAX_BODY_BYTES
/** 접속이 끊기면 Workers가 finally를 돌리지 않기도 한다. 놓지 못한 몫은 이 시간이 지나면 세지 않는다. */
const HOLD_MS = 2 * 60_000
const RETRY_SECONDS = 10
const holds = new Set<{ bytes: number; until: number }>()

/** 본문을 읽기 전에 그만큼 자리를 잡는다. 크기를 알 수 없으면 가장 큰 것으로 본다. */
function hold(request: Request) {
  const length = request.headers.get('content-length')
  const bytes = length !== null && /^\d+$/.test(length) ? Number(length) : MAX_BODY_BYTES
  if (bytes > MAX_BODY_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE')
  const now = Date.now()
  let held = 0
  for (const other of holds) {
    if (other.until <= now) holds.delete(other)
    else held += other.bytes
  }
  if (held + bytes > MAX_HELD_BYTES) throw new ApiError('RATE_LIMITED', {}, { 'retry-after': String(RETRY_SECONDS) })
  const mine = { bytes, until: now + HOLD_MS }
  holds.add(mine)
  return { bytes, release: () => holds.delete(mine) }
}

const MIME_TYPES = new Set(['video/mp4', 'video/webm'])
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/**
 * 요청을 검사하고 Google에 보낼 본문을 만든다.
 * Workers 메모리는 128MB뿐이라 클립을 JSON 문자열로 다시 만들지 않고 바이트로 한 번만 옮긴다.
 * 함수를 나눈 까닭은 Google의 답을 기다리는 동안 받은 클립 문자열을 붙들지 않기 위해서다.
 */
async function readUpstreamBody(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const { clip, mimeType } = await readObject(request, maxBytes, ['clip', 'mimeType'])
  if (typeof clip !== 'string' || clip.length === 0 || clip.length % 4 !== 0 || !BASE64.test(clip)) throw new ApiError('INVALID_REQUEST')
  // 정규식은 마지막으로 맞은 문자열을 요청이 끝난 뒤에도 붙든다(RegExp.input). 짧은 글자로 바꿔 클립을 놓아준다.
  BASE64.test('AAAA')
  if (typeof mimeType !== 'string' || !MIME_TYPES.has(mimeType)) throw new ApiError('INVALID_REQUEST')

  const dataKey = '"data":"'
  const envelope = JSON.stringify({
    model: DECISION_MODEL,
    input: [{ type: 'video', data: '', mime_type: mimeType }],
    questions: buildHandQuestions(),
  })
  const at = envelope.indexOf(dataKey) + dataKey.length
  const encoder = new TextEncoder()
  const head = encoder.encode(envelope.slice(0, at))
  const tail = encoder.encode(envelope.slice(at))
  // base64는 한 글자가 1바이트다.
  const bytes = new Uint8Array(head.length + clip.length + tail.length)
  bytes.set(head)
  encoder.encodeInto(clip, bytes.subarray(head.length))
  bytes.set(tail, head.length + clip.length)
  return bytes
}

async function askGoogle(projectId: string, token: string, body: Uint8Array<ArrayBuffer>): Promise<unknown> {
  try {
    const response = await fetch(DECISIONS_ENDPOINT(projectId), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body,
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) throw new Error('upstream')
    return await response.json()
  } catch {
    throw new ApiError('DECISION_UNAVAILABLE')
  }
}

export const onRequest = route({
  async POST({ request, env }) {
    // 이 API는 화면에서 실험을 끈 배포에도 들어 있다. GCP 설정이 없는 서버에서는 DB도 Google도 부르지 않는다.
    if (!hasGcpConfig(env)) throw new ApiError('NOT_CONFIGURED')
    const secret = requireSecret(env)
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.decisionPerUser)

    const { bytes, release } = hold(request)
    let data: unknown
    try {
      const body = await readUpstreamBody(request, bytes)
      const token = await getAccessToken(env)
      data = await askGoogle(env.GCP_PROJECT_ID, token, body)
    } finally {
      release()
    }
    const recognition = parseHandAnswers(data)
    if (recognition === null) throw new ApiError('DECISION_UNAVAILABLE')
    return json({ recognition, verdict: gateRecognition(recognition) })
  },
})
