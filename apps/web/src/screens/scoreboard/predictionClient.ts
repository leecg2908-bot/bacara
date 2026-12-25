// /api/v1/predict 호출. 오류는 코드로만 전하고 문구는 화면이 번역 사전에서 고른다 (sync/apiClient.ts와 같은 약속).
import { normalizeProbabilities } from '@scoreboard/core'
import type { Probability, Winner } from '@scoreboard/core'
import { ApiError } from '../../sync/apiClient.ts'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export async function predictWithGoogleModel(winners: readonly Winner[]): Promise<Probability> {
  let response: Response
  let data: unknown
  try {
    response = await fetch('/api/v1/predict', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ winners }),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    data = text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined
  } catch {
    throw new ApiError(0, 'NETWORK')
  }
  if (response.ok) {
    const probabilities = isRecord(data) ? normalizeProbabilities(data.probabilities) : null
    if (probabilities) return probabilities
    throw new ApiError(502, 'INVALID_RESPONSE')
  }
  const error = isRecord(data) && isRecord(data.error) ? data.error : {}
  throw new ApiError(response.status, typeof error.code === 'string' ? error.code : 'UNKNOWN')
}
