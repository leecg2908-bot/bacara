// /api/v1/decision 호출. 오류는 코드로만 전하고 문구는 화면이 번역 사전에서 고른다 (sync/apiClient.ts와 같은 약속).
import { areHandCards, gateRecognition, readHand } from '@scoreboard/core'
import type { HandRecognition, RecognitionVerdict } from '@scoreboard/core'
import { ApiError } from '../../sync/apiClient.ts'

/** 서버 본문 상한(36MB)에서 base64 부풀림(4/3)을 뺀 값보다 작게 둔다. */
export const MAX_CLIP_BYTES = 25 * 1024 * 1024
export const CLIP_MIME_TYPES = ['video/mp4', 'video/webm'] as const

export interface DecisionResult {
  recognition: HandRecognition
  verdict: RecognitionVerdict
}

const STRICTNESS: Record<RecognitionVerdict, number> = { accept: 0, ask: 1, reject: 2 }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export async function toBase64(clip: Blob): Promise<string> {
  const bytes = new Uint8Array(await clip.arrayBuffer())
  let binary = ''
  const step = 0x8000
  for (let offset = 0; offset < bytes.length; offset += step) binary += String.fromCharCode(...bytes.subarray(offset, offset + step))
  return btoa(binary)
}

/** 서버 응답을 다시 확인한다. 카드가 룰에 맞고 판정이 신뢰도와 일치해야 한다. */
function readResult(data: unknown): DecisionResult | null {
  if (!isRecord(data) || !isRecord(data.recognition)) return null
  const { recognition } = data as { recognition: Record<string, unknown> }
  const { cards, minConfidence, declaredWinner } = recognition
  if (!areHandCards(cards) || typeof minConfidence !== 'number' || typeof recognition.consistent !== 'boolean') return null
  const reading = readHand(cards)
  if (!reading || reading.winner !== recognition.winner) return null
  if (declaredWinner !== 'banker' && declaredWinner !== 'player' && declaredWinner !== 'tie') return null
  const checked: HandRecognition = {
    cards,
    winner: reading.winner,
    declaredWinner,
    playerPair: recognition.playerPair === true,
    bankerPair: recognition.bankerPair === true,
    newShoe: recognition.newShoe === true,
    minConfidence,
    consistent: reading.winner === declaredWinner,
  }
  // 서버가 말한 판정과 이쪽에서 다시 계산한 판정 중 더 보수적인 쪽을 쓴다.
  const server = data.verdict
  if (server !== 'accept' && server !== 'ask' && server !== 'reject') return null
  const verdict = STRICTNESS[server] > STRICTNESS[gateRecognition(checked)] ? server : gateRecognition(checked)
  return { recognition: checked, verdict }
}

export async function readClip(clip: Blob, mimeType: string): Promise<DecisionResult> {
  let response: Response
  let data: unknown
  try {
    response = await fetch('/api/v1/decision', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clip: await toBase64(clip), mimeType }),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await response.text()
    data = text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined
  } catch {
    throw new ApiError(0, 'NETWORK')
  }
  if (response.ok) {
    const result = readResult(data)
    if (result) return result
    throw new ApiError(502, 'INVALID_RESPONSE')
  }
  const error = isRecord(data) && isRecord(data.error) ? data.error : {}
  throw new ApiError(response.status, typeof error.code === 'string' ? error.code : 'UNKNOWN')
}
