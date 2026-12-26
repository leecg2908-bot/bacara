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

export const onRequest = route({
  async POST({ request, env }) {
    // 이 API는 화면에서 실험을 끈 배포에도 들어 있다. GCP 설정이 없는 서버에서는 DB도 Google도 부르지 않는다.
    if (!hasGcpConfig(env)) throw new ApiError('NOT_CONFIGURED')
    const secret = requireSecret(env)
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.decisionPerUser)

    const body = await readObject(request, MAX_BODY_BYTES, ['clip', 'mimeType'])
    const { clip, mimeType } = body
    if (typeof clip !== 'string' || clip.length === 0 || clip.length % 4 !== 0 || !BASE64.test(clip)) throw new ApiError('INVALID_REQUEST')
    if (typeof mimeType !== 'string' || !MIME_TYPES.has(mimeType)) throw new ApiError('INVALID_REQUEST')

    const token = await getAccessToken(env)
    let data: unknown
    try {
      const response = await fetch(DECISIONS_ENDPOINT(env.GCP_PROJECT_ID), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        // 입력 블록 형식은 실제 첫 호출에서 검증해야 한다. 어긋나면 이 한 줄만 고친다.
        body: JSON.stringify({
          model: DECISION_MODEL,
          input: [{ type: 'video', data: clip, mime_type: mimeType }],
          questions: buildHandQuestions(),
        }),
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
