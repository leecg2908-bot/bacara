import { describe, expect, it } from 'vitest'
import { createShoeState, isOverdrawn, isValidObservation, observeCards, totalCards } from './shoeState.ts'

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

describe('isOverdrawn', () => {
  const repeat = <T>(count: number, round: T): T[] => Array.from({ length: count }, () => round)

  it('같은 값의 카드가 슈에 든 장수를 넘어야 참이다', () => {
    const nines = repeat(8, { cards: [9, 9, 9, 9] })
    expect(isOverdrawn(nines)).toBe(false)
    expect(isOverdrawn([...nines, { cards: [0, 1, 2, 3] }])).toBe(false)
    expect(isOverdrawn([...nines, { cards: [0, 9, 2, 3] }])).toBe(true)
    const tens = repeat(32, { cards: [0, 0, 0, 0] })
    expect(isOverdrawn(tens)).toBe(false)
    expect(isOverdrawn([...tens, { cards: [0, 1, 2, 3] }])).toBe(true)
  })

  it('카드를 적지 않은 판은 4장으로 세고, 모두 합쳐 슈의 장수를 넘어야 참이다', () => {
    expect(isOverdrawn([])).toBe(false)
    expect(isOverdrawn(repeat(104, {}))).toBe(false)
    expect(isOverdrawn(repeat(105, {}))).toBe(true)
    // 6장 + 102판 x 4장 = 414장, 6장 + 103판 x 4장 = 418장
    const six = { cards: [1, 2, 3, 0, 5, 6] }
    expect(isOverdrawn([six, ...repeat(102, {})])).toBe(false)
    expect(isOverdrawn([six, ...repeat(103, {})])).toBe(true)
  })

  it('덱 수를 따르고 형식이 틀린 카드는 적지 않은 것으로 본다', () => {
    expect(isOverdrawn([{ cards: [9, 9, 9, 9] }, { cards: [9, 1, 2, 3] }], 1)).toBe(true)
    expect(isOverdrawn([{ cards: [9, 9, 9, 9] }, { cards: [9, 9, 9] }], 1)).toBe(false)
  })
})
