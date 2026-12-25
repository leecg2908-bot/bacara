// 다음 판 B/P/T 확률을 구글 생성형 모델에 물어 보는 프록시 (설계 docs/planning/09-prediction-design.md c).
// API 키는 서버에만 두고, 모델이 돌려준 값은 확률 세 개인지 검증한 뒤에만 내보낸다.
import { normalizeProbabilities } from '@scoreboard/core'
import type { Winner } from '@scoreboard/core'
import { requireSecret } from './_lib/crypto.ts'
import { ApiError, json, readObject, route } from './_lib/http.ts'
import { clientIp, enforceLimit, limits } from './_lib/rateLimit.ts'
import { requireSession } from './_lib/session.ts'

const MAX_ROUNDS = 500
const MODEL = 'gemini-2.0-flash'
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`
const WINNERS = new Set<Winner>(['banker', 'player', 'tie'])

const PROMPT = `You are given the recorded outcomes of a baccarat shoe as a JSON array of "banker", "player" and "tie", oldest first.
Estimate the probability of each outcome for the next round.
Remember each round is independent: the theoretical probabilities are banker 0.4586, player 0.4462, tie 0.0952, and long observed streaks do not change the next round.
Answer with a JSON object only, like {"banker":0.46,"player":0.44,"tie":0.10}. The three numbers must be between 0 and 1.`

interface ModelResponse {
  candidates?: { content?: { parts?: { text?: string }[] } }[]
}

/** 모델이 돌려준 문장에서 JSON 객체를 찾아 확률로 고른다. 못 찾으면 null. */
export function extractProbabilities(text: string) {
  const match = /\{[^{}]*\}/.exec(text)
  if (!match) return null
  try {
    return normalizeProbabilities(JSON.parse(match[0]))
  } catch {
    return null
  }
}

async function askModel(apiKey: string, winners: readonly Winner[]) {
  let response: Response
  try {
    response = await fetch(`${ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `${PROMPT}\nOutcomes: ${JSON.stringify(winners)}` }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 64 },
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new ApiError('PREDICTION_UNAVAILABLE')
  }
  if (!response.ok) throw new ApiError('PREDICTION_UNAVAILABLE')
  let data: ModelResponse
  try {
    data = (await response.json()) as ModelResponse
  } catch {
    throw new ApiError('PREDICTION_UNAVAILABLE')
  }
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? ''
  const probabilities = extractProbabilities(text)
  if (!probabilities) throw new ApiError('PREDICTION_UNAVAILABLE')
  return probabilities
}

export const onRequest = route({
  async POST({ request, env }) {
    const secret = requireSecret(env)
    await enforceLimit(env.DB, secret, `ip:${clientIp(request)}`, limits.syncPerIp)
    const { userId } = await requireSession(env.DB, request)
    await enforceLimit(env.DB, secret, `user:${userId}`, limits.predictPerUser)
    if (!env.GOOGLE_API_KEY) throw new ApiError('NOT_CONFIGURED')

    const body = await readObject(request, 32 * 1024, ['winners'])
    const winners = body.winners
    if (!Array.isArray(winners) || winners.length > MAX_ROUNDS || !winners.every((winner) => WINNERS.has(winner as Winner))) {
      throw new ApiError('INVALID_REQUEST')
    }
    return json({ probabilities: await askModel(env.GOOGLE_API_KEY, winners as Winner[]) })
  },
})
