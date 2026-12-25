// 한 판의 카드 배열 검증과 승자 계산. 영상 인식 결과의 오류를 룰로 걸러내는 데 쓴다.
// 카드는 딜 순서(플레이어1, 뱅커1, 플레이어2, 뱅커2[, 플레이어3][, 뱅커3])의 바카라 값 0~9다. 0은 10/J/Q/K.
import type { Winner } from './types.ts'

export function isCardValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9
}

/** 4~6장이고 모두 0~9인 배열인지만 확인한다. 드로우 룰은 readHand가 본다. */
export function areHandCards(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 4 && value.length <= 6 && value.every(isCardValue)
}

/** 플레이어가 세 번째 카드 d를 받았을 때 뱅커(합계 bankerTotal)가 세 번째 카드를 받는지. */
export function bankerDrawsThird(bankerTotal: number, playerThird: number): boolean {
  if (bankerTotal <= 2) return true
  if (bankerTotal === 3) return playerThird !== 8
  if (bankerTotal === 4) return playerThird >= 2 && playerThird <= 7
  if (bankerTotal === 5) return playerThird >= 4 && playerThird <= 7
  if (bankerTotal === 6) return playerThird === 6 || playerThird === 7
  return false
}

export interface HandReading {
  playerCards: number[]
  bankerCards: number[]
  playerTotal: number
  bankerTotal: number
  winner: Winner
}

/** 카드 배열을 룰대로 읽는다. 장수나 드로우 패턴이 룰에 어긋나면 null. */
export function readHand(cards: readonly number[]): HandReading | null {
  if (!areHandCards(cards)) return null
  const [p1, b1, p2, b2] = cards as [number, number, number, number]
  const playerCards = [p1, p2]
  const bankerCards = [b1, b2]
  let playerTotal = (p1 + p2) % 10
  let bankerTotal = (b1 + b2) % 10

  let expectedLength = 4
  if (playerTotal < 8 && bankerTotal < 8) {
    if (playerTotal <= 5) {
      const third = cards[4]
      if (third === undefined) return null
      playerCards.push(third)
      playerTotal = (playerTotal + third) % 10
      expectedLength = 5
      if (bankerDrawsThird(bankerTotal, third)) expectedLength = 6
    } else if (bankerTotal <= 5) {
      expectedLength = 5
    }
  }
  if (cards.length !== expectedLength) return null

  if (expectedLength === 6) {
    bankerCards.push(cards[5]!)
    bankerTotal = (bankerTotal + cards[5]!) % 10
  } else if (expectedLength === 5 && playerCards.length === 2) {
    bankerCards.push(cards[4]!)
    bankerTotal = (bankerTotal + cards[4]!) % 10
  }

  const winner: Winner = playerTotal > bankerTotal ? 'player' : bankerTotal > playerTotal ? 'banker' : 'tie'
  return { playerCards, bankerCards, playerTotal, bankerTotal, winner }
}
