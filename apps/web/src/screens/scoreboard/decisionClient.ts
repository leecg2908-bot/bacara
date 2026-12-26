// /api/v1/decision 호출. 오류는 코드로만 전하고 문구는 화면이 번역 사전에서 고른다 (sync/apiClient.ts와 같은 약속).
import { areHandCards, gateRecognition, readHand } from '@scoreboard/core'
import type { HandRecognition, RecognitionVerdict } from '@scoreboard/core'
import { ApiError } from '../../sync/apiClient.ts'

/** 서버 본문 상한(36MB)에서 base64 부풀림(4/3)을 뺀 값보다 작게 둔다. */
export const MAX_CLIP_BYTES = 25 * 1024 * 1024
export const CLIP_MIME_TYPES = ['video/mp4', 'video/webm'] as const
export const RECORDING_MIME_TYPES = [...CLIP_MIME_TYPES, 'video/quicktime'] as const

export type ClipMimeType = (typeof CLIP_MIME_TYPES)[number]

export interface DecisionResult {
  recognition: HandRecognition
  verdict: RecognitionVerdict
}

export interface ReadClipOptions {
  signal?: AbortSignal
  fetcher?: typeof fetch
}

const STRICTNESS: Record<RecognitionVerdict, number> = { accept: 0, ask: 1, reject: 2 }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isUnknownMime = (type: string) => type === '' || type === 'application/octet-stream'

/** 일부 휴대폰과 WebView는 확장자만 있고 MIME을 비워 보내므로 확장자로 보완한다. */
export function clipMimeType(file: Pick<File, 'type' | 'name'>): ClipMimeType | null {
  if ((CLIP_MIME_TYPES as readonly string[]).includes(file.type)) return file.type as ClipMimeType
  if (file.type === 'video/x-m4v') return 'video/mp4'
  if (isUnknownMime(file.type)) {
    if (/\.mp4$/i.test(file.name)) return 'video/mp4'
    if (/\.webm$/i.test(file.name)) return 'video/webm'
  }
  return null
}

export function isRecordingFile(file: Pick<File, 'type' | 'name'>): boolean {
  if ((RECORDING_MIME_TYPES as readonly string[]).includes(file.type) || file.type === 'video/x-m4v') return true
  return isUnknownMime(file.type) && /\.(mp4|webm|mov)$/i.test(file.name)
}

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
  if (
    !areHandCards(cards) ||
    typeof minConfidence !== 'number' ||
    !Number.isFinite(minConfidence) ||
    minConfidence < 0 ||
    minConfidence > 1 ||
    typeof recognition.consistent !== 'boolean'
  ) {
    return null
  }
  const reading = readHand(cards)
  if (!reading || reading.winner !== recognition.winner) return null
  if (declaredWinner !== 'banker' && declaredWinner !== 'player' && declaredWinner !== 'tie') return null
  const playerPair = recognition.playerPair === true
  const bankerPair = recognition.bankerPair === true
  const pairsPossible =
    (!playerPair || reading.playerCards[0] === reading.playerCards[1]) &&
    (!bankerPair || reading.bankerCards[0] === reading.bankerCards[1])
  const checked: HandRecognition = {
    cards: [...cards],
    winner: reading.winner,
    declaredWinner,
    playerPair,
    bankerPair,
    newShoe: recognition.newShoe === true,
    minConfidence,
    consistent: recognition.consistent && reading.winner === declaredWinner && pairsPossible,
  }
  // 서버가 말한 판정과 이쪽에서 다시 계산한 판정 중 더 보수적인 쪽을 쓴다.
  const server = data.verdict
  if (server !== 'accept' && server !== 'ask' && server !== 'reject') return null
  const local = gateRecognition(checked)
  const verdict = STRICTNESS[server] > STRICTNESS[local] ? server : local
  return { recognition: checked, verdict }
}

export async function readClip(clip: Blob, mimeType: string, options: ReadClipOptions = {}): Promise<DecisionResult> {
  if (options.signal?.aborted) throw new DOMException('영상 판독을 멈췄습니다.', 'AbortError')
  if (clip.size > MAX_CLIP_BYTES) throw new ApiError(413, 'PAYLOAD_TOO_LARGE')

  let response: Response
  let data: unknown
  try {
    const encoded = await toBase64(clip)
    if (options.signal?.aborted) throw new DOMException('영상 판독을 멈췄습니다.', 'AbortError')
    const timeout = AbortSignal.timeout(60_000)
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
    const send = options.fetcher ?? fetch
    response = await send('/api/v1/decision', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clip: encoded, mimeType }),
      signal,
    })
    const text = await response.text()
    data = text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new ApiError(0, 'NETWORK')
  }
  if (response.ok) {
    const result = readResult(data)
    if (result) return result
    throw new ApiError(502, 'INVALID_RESPONSE')
  }
  const error = isRecord(data) && isRecord(data.error) ? data.error : {}
  const seconds = Number(response.headers.get('retry-after'))
  throw new ApiError(response.status, typeof error.code === 'string' ? error.code : 'UNKNOWN', {
    retryAfterMs: seconds > 0 ? seconds * 1000 : undefined,
  })
}
