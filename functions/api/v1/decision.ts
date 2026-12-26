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
const MIME_TYPES = new Set(['video/mp4', 'video/webm'])
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/**
 * 요청을 검사하고 Google에 보낼 본문을 만든다.
 * Workers 메모리는 128MB뿐이라 클립을 JSON 문자열로 다시 만들지 않고 바이트로 한 번만 옮긴다.
 * 함수를 나눈 까닭은 Google의 답을 기다리는 동안 받은 클립 문자열을 붙들지 않기 위해서다.
 */
async function readUpstreamBody(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  const { clip, mimeType } = await readObject(request, MAX_BODY_BYTES, ['clip', 'mimeType'])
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

export const onRequest = route({
  async POST({ request, env }) {
    // 이 API는 화면에서 실험을 끈 배포에도 들어 있다. GCP 설정이 없는 서버에서는 DB도 Google도 부르지 않는다.
    if (!hasGcpConfig(env)) throw new ApiError('NOT_CONFIGURED')
    const secret = requireSecret(env)
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.decisionPerUser)

    const body = await readUpstreamBody(request)
    const token = await getAccessToken(env)
    let data: unknown
    try {
      const response = await fetch(DECISIONS_ENDPOINT(env.GCP_PROJECT_ID), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body,
        signal: AbortSignal.timeout(30_000),
      })
      if (!response.ok) throw new Error('upstream')
      data = await response.json()
    } catch {
      throw new ApiError('DECISION_UNAVAILABLE')
    }
    const recognition = parseHandAnswers(data)
    if (recognition === null) throw new ApiError('DECISION_UNAVAILABLE')
    return json({ recognition, verdict: gateRecognition(recognition) })
  },
})
