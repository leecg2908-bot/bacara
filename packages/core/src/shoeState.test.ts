import { describe, expect, it } from 'vitest'
import { createShoeState, isValidObservation, observeCards, totalCards } from './shoeState.ts'

describe('shoeState', () => {
  it('8덱은 416장이고 0값이 128장이다', () => {
    const state = createShoeState()
    expect(totalCards(state)).toBe(416)
    expect(state.counts[0]).toBe(128)
    expect(state.counts[5]).toBe(32)
  })
  it('덱 수가 올바르지 않으면 RangeError다', () => {
    expect(() => createShoeState(0)).toThrow(RangeError)
    expect(() => createShoeState(1.5)).toThrow(RangeError)
  })
  it('관측은 새 상태를 돌려주고 원본을 바꾸지 않는다', () => {
    const state = createShoeState()
    const next = observeCards(state, [0, 0, 9, 1])
    expect(next.counts[0]).toBe(126)
    expect(next.counts[9]).toBe(31)
    expect(state.counts[0]).toBe(128)
    expect(totalCards(next)).toBe(412)
  })
  it('재고를 넘거나 형식이 틀린 관측은 거부한다', () => {
    const state = observeCards(createShoeState(1), [1, 1, 1, 1])
    expect(isValidObservation(state, [1, 2, 3, 4])).toBe(false)
    expect(() => observeCards(state, [1, 2, 3, 4])).toThrow(RangeError)
    expect(isValidObservation(createShoeState(), [1, 2, 3])).toBe(false)
  })
})
