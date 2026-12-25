// Gemini Decision 2(Vertex AI Decisions API) 요청·응답 규약. 네트워크 호출은 하지 않는다.
// 모델은 영상 속 카드를 읽는 "눈"일 뿐이고, 확률은 exactOdds가 계산한다.
import { readHand } from './handCards.ts'
import type { Winner } from './types.ts'

export const DECISION_MODEL = 'gemini-decision-2'

export const DECISIONS_ENDPOINT = (project: string): string =>
  `https://aiplatform.googleapis.com/v1beta1/projects/${encodeURIComponent(project)}/locations/global/decisions`

export const RANKS = ['ace', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king'] as const
export type Rank = (typeof RANKS)[number]

const RANK_VALUE: Record<Rank, number> = {
  ace: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 0, jack: 0, queen: 0, king: 0,
}

export function rankValue(rank: string): number | null {
  return Object.hasOwn(RANK_VALUE, rank) ? RANK_VALUE[rank as Rank] : null
}

export type DecisionQuestion =
  | { id: string; type: 'choice'; prompt: string; choices: readonly string[] }
  | { id: string; type: 'noul'; prompt: string }

const CARD_IDS = ['player_card_1', 'player_card_2', 'banker_card_1', 'banker_card_2', 'player_card_3', 'banker_card_3'] as const

const CARD_PROMPT: Record<(typeof CARD_IDS)[number], string> = {
  player_card_1: '플레이어 자리의 첫 번째 카드의 숫자/문자는?',
  player_card_2: '플레이어 자리의 두 번째 카드의 숫자/문자는?',
  banker_card_1: '뱅커 자리의 첫 번째 카드의 숫자/문자는?',
  banker_card_2: '뱅커 자리의 두 번째 카드의 숫자/문자는?',
  player_card_3: '플레이어 자리의 세 번째 카드의 숫자/문자는? 세 번째 카드가 없으면 아무 값이나 고른다.',
  banker_card_3: '뱅커 자리의 세 번째 카드의 숫자/문자는? 세 번째 카드가 없으면 아무 값이나 고른다.',
}

export function buildHandQuestions(): DecisionQuestion[] {
  const cards: DecisionQuestion[] = CARD_IDS.slice(0, 4).map((id) => ({ id, type: 'choice', prompt: CARD_PROMPT[id], choices: RANKS }))
  return [
    ...cards,
    { id: 'player_third', type: 'noul', prompt: '플레이어가 세 번째 카드를 받았는가?' },
    { id: 'banker_third', type: 'noul', prompt: '뱅커가 세 번째 카드를 받았는가?' },
    ...CARD_IDS.slice(4).map((id): DecisionQuestion => ({ id, type: 'choice', prompt: CARD_PROMPT[id], choices: RANKS })),
    { id: 'declared_winner', type: 'choice', prompt: '이 판의 승자는? (화면의 표시나 카드 합계 기준)', choices: ['banker', 'player', 'tie'] },
    { id: 'player_pair', type: 'noul', prompt: '플레이어의 첫 두 장이 같은 숫자(페어)인가?' },
    { id: 'banker_pair', type: 'noul', prompt: '뱅커의 첫 두 장이 같은 숫자(페어)인가?' },
    { id: 'new_shoe', type: 'noul', prompt: '셔플하거나 새 슈를 시작하는 장면인가?' },
  ]
}

export interface HandRecognition {
  /** 딜 순서의 카드 값 0~9 (4~6장) */
  cards: number[]
  /** 카드 룰로 계산한 승자 */
  winner: Winner
  /** 모델이 직접 답한 승자 */
  declaredWinner: Winner
  playerPair: boolean
  bankerPair: boolean
  newShoe: boolean
  /** 쓰인 모든 답의 신뢰도 중 최솟값 */
  minConfidence: number
  /** 룰 계산 승자와 모델 선언 승자가 같은가 */
  consistent: boolean
}

export type RecognitionVerdict = 'accept' | 'ask' | 'reject'

export const ACCEPT_CONFIDENCE = 0.99
export const REJECT_CONFIDENCE = 0.9

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const WINNERS: readonly string[] = ['banker', 'player', 'tie']

function confidenceOf(answer: Record<string, unknown>): number | null {
  const { confidence } = answer
  return typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null
}

/** Decisions API의 answers 맵을 읽는다. 형식이나 카드 룰에 맞지 않으면 null. */
export function parseHandAnswers(value: unknown): HandRecognition | null {
  if (!isRecord(value)) return null
  const answers = isRecord(value.answers) ? value.answers : value
  let minConfidence = 1

  const noul = (id: string): boolean | null => {
    const answer = answers[id]
    if (!isRecord(answer) || typeof answer.noul !== 'boolean') return null
    const confidence = confidenceOf(answer)
    if (confidence === null) return null
    minConfidence = Math.min(minConfidence, confidence)
    return answer.noul
  }
  const choice = (id: string): string | null => {
    const answer = answers[id]
    if (!isRecord(answer) || typeof answer.choice !== 'string') return null
    const confidence = confidenceOf(answer)
    if (confidence === null) return null
    minConfidence = Math.min(minConfidence, confidence)
    return answer.choice
  }
  const card = (id: string): number | null => {
    const picked = choice(id)
    return picked === null ? null : rankValue(picked)
  }

  const playerThird = noul('player_third')
  const bankerThird = noul('banker_third')
  const declared = choice('declared_winner')
  const playerPair = noul('player_pair')
  const bankerPair = noul('banker_pair')
  const newShoe = noul('new_shoe')
  if (playerThird === null || bankerThird === null || declared === null || !WINNERS.includes(declared)) return null
  if (playerPair === null || bankerPair === null || newShoe === null) return null

  const cards: Array<number | null> = [card('player_card_1'), card('banker_card_1'), card('player_card_2'), card('banker_card_2')]
  if (playerThird) cards.push(card('player_card_3'))
  if (bankerThird) cards.push(card('banker_card_3'))
  if (cards.some((entry) => entry === null)) return null
  const dealt = cards as number[]

  const reading = readHand(dealt)
  if (reading === null) return null
  const declaredWinner = declared as Winner
  return {
    cards: dealt,
    winner: reading.winner,
    declaredWinner,
    playerPair,
    bankerPair,
    newShoe,
    minConfidence,
    consistent: reading.winner === declaredWinner,
  }
}

/** 수용: 신뢰도 ≥ 0.99이고 일치. 거절: 신뢰도 < 0.90. 그 외는 사람에게 묻는다. */
export function gateRecognition(recognition: HandRecognition): RecognitionVerdict {
  if (recognition.minConfidence < REJECT_CONFIDENCE) return 'reject'
  if (recognition.minConfidence >= ACCEPT_CONFIDENCE && recognition.consistent) return 'accept'
  return 'ask'
}
