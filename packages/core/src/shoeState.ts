// 슈에 남은 카드 구성 추적. 값 0(10/J/Q/K)은 덱당 16장, 1~9는 4장씩이다.
import { areHandCards } from './handCards.ts'

export interface ShoeState {
  /** counts[v] = 값 v인 남은 카드 수 */
  counts: readonly number[]
}

export function createShoeState(decks = 8): ShoeState {
  if (!Number.isInteger(decks) || decks < 1) throw new RangeError('decks must be a positive integer')
  return { counts: Array.from({ length: 10 }, (_, value) => (value === 0 ? 16 : 4) * decks) }
}

export function totalCards(state: ShoeState): number {
  return state.counts.reduce((sum, count) => sum + count, 0)
}

/** 이 카드들을 남은 구성에서 뺄 수 있는지(장수 형식이 맞고 재고가 충분한지). */
export function isValidObservation(state: ShoeState, cards: readonly number[]): boolean {
  if (!areHandCards(cards)) return false
  const needed = new Array<number>(10).fill(0)
  for (const card of cards) needed[card]! += 1
  return needed.every((count, value) => count <= state.counts[value]!)
}

/** 관측한 카드를 뺀 새 상태를 돌려준다. 입력 상태는 바꾸지 않는다. 재고를 넘으면 RangeError. */
export function observeCards(state: ShoeState, cards: readonly number[]): ShoeState {
  if (!isValidObservation(state, cards)) throw new RangeError('cards cannot be drawn from this shoe')
  const counts = [...state.counts]
  for (const card of cards) counts[card]! -= 1
  return { counts }
}
