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

/** Decisions API의 questions 값. choice의 criteria는 { 선택지: 설명 }이다. */
export type DecisionQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'noul'; instructions: string }

type CardId = 'player_card_1' | 'player_card_2' | 'banker_card_1' | 'banker_card_2' | 'player_card_3' | 'banker_card_3'

const CARD_INSTRUCTION: Record<CardId, string> = {
  player_card_1: 'Rank of the first card in the Player position.',
  player_card_2: 'Rank of the second card in the Player position.',
  banker_card_1: 'Rank of the first card in the Banker position.',
  banker_card_2: 'Rank of the second card in the Banker position.',
  player_card_3: 'Rank of the third card in the Player position, the card laid sideways next to the first two. If there is no third card, pick any rank.',
  banker_card_3: 'Rank of the third card in the Banker position, the card laid sideways next to the first two. If there is no third card, pick any rank.',
}

const RANK_CRITERIA: Record<Rank, string> = {
  ace: 'Ace (A)', two: 'The number 2', three: 'The number 3', four: 'The number 4', five: 'The number 5', six: 'The number 6',
  seven: 'The number 7', eight: 'The number 8', nine: 'The number 9', ten: 'The number 10', jack: 'Jack (J)', queen: 'Queen (Q)', king: 'King (K)',
}

/** 질문 id → 질문. 요청의 questions 필드에 그대로 넣는다. */
export function buildHandQuestions(): Record<string, DecisionQuestion> {
  const card = (id: CardId): DecisionQuestion => ({ type: 'choice', instructions: CARD_INSTRUCTION[id], criteria: { ...RANK_CRITERIA } })
  return {
    player_card_1: card('player_card_1'),
    player_card_2: card('player_card_2'),
    banker_card_1: card('banker_card_1'),
    banker_card_2: card('banker_card_2'),
    player_third: {
      type: 'noul',
      instructions: 'Does the Player position show a third card? A third card is drawn after the first two and is usually laid sideways (rotated 90 degrees) next to them.',
    },
    banker_third: {
      type: 'noul',
      instructions: 'Does the Banker position show a third card? A third card is drawn after the first two and is usually laid sideways (rotated 90 degrees) next to them.',
    },
    player_card_3: card('player_card_3'),
    banker_card_3: card('banker_card_3'),
    declared_winner: {
      type: 'choice',
      instructions: 'Which side won this round, according to the card totals or the on-screen result?',
      criteria: { banker: 'Banker has the higher total', player: 'Player has the higher total', tie: 'Both totals are equal' },
    },
    player_pair: { type: 'noul', instructions: 'Are the first two Player cards the same rank (a pair)?' },
    banker_pair: { type: 'noul', instructions: 'Are the first two Banker cards the same rank (a pair)?' },
    new_shoe: { type: 'noul', instructions: 'Does the clip show a shuffle or the start of a new shoe?' },
  }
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
  /** 룰 계산 승자·페어와 모델 선언 승자·페어가 같은가 */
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
    // 문서의 noul 값은 "예"일 확률(0~1)이다.
    if (!isRecord(answer) || typeof answer.noul !== 'number' || !(answer.noul >= 0 && answer.noul <= 1)) return null
    const confidence = confidenceOf(answer)
    if (confidence === null) return null
    minConfidence = Math.min(minConfidence, confidence)
    return answer.noul >= 0.5
  }
  const choice = (id: string): string | null => {
    const answer = answers[id]
    if (!isRecord(answer) || typeof answer.choice !== 'string') return null
    const confidence = confidenceOf(answer)
    if (confidence === null) return null
    minConfidence = Math.min(minConfidence, confidence)
    return answer.choice
  }
  const card = (id: string): { rank: string; value: number } | null => {
    const picked = choice(id)
    if (picked === null) return null
    const numeric = rankValue(picked)
    return numeric === null ? null : { rank: picked, value: numeric }
  }

  const playerThird = noul('player_third')
  const bankerThird = noul('banker_third')
  const declared = choice('declared_winner')
  const playerPair = noul('player_pair')
  const bankerPair = noul('banker_pair')
  const newShoe = noul('new_shoe')
  if (playerThird === null || bankerThird === null || declared === null || !WINNERS.includes(declared)) return null
  if (playerPair === null || bankerPair === null || newShoe === null) return null

  const p1 = card('player_card_1')
  const b1 = card('banker_card_1')
  const p2 = card('player_card_2')
  const b2 = card('banker_card_2')
  if (!p1 || !b1 || !p2 || !b2) return null
  const dealt: number[] = [p1.value, b1.value, p2.value, b2.value]
  if (playerThird) {
    const p3 = card('player_card_3')
    if (!p3) return null
    dealt.push(p3.value)
  }
  if (bankerThird) {
    const b3 = card('banker_card_3')
    if (!b3) return null
    dealt.push(b3.value)
  }

  const reading = readHand(dealt)
  if (
    reading === null ||
    reading.playerCards.length !== (playerThird ? 3 : 2) ||
    reading.bankerCards.length !== (bankerThird ? 3 : 2)
  ) {
    return null
  }
  const declaredWinner = declared as Winner
  const pairsConsistent = (p1.rank === p2.rank) === playerPair && (b1.rank === b2.rank) === bankerPair
  return {
    cards: dealt,
    winner: reading.winner,
    declaredWinner,
    playerPair,
    bankerPair,
    newShoe,
    minConfidence,
    consistent: reading.winner === declaredWinner && pairsConsistent,
  }
}

/** 수용: 신뢰도 ≥ 0.99이고 일치하며 새 슈 전환 장면이 아님. 거절: 신뢰도 < 0.90. 그 외는 사람에게 묻는다. */
export function gateRecognition(recognition: HandRecognition): RecognitionVerdict {
  if (recognition.minConfidence < REJECT_CONFIDENCE) return 'reject'
  if (recognition.minConfidence >= ACCEPT_CONFIDENCE && recognition.consistent && !recognition.newShoe) return 'accept'
  return 'ask'
}
