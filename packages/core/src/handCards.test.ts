import { describe, expect, it } from 'vitest'
import { areHandCards, bankerDrawsThird, isCardValue, readHand } from './handCards.ts'

describe('isCardValue / areHandCards', () => {
  it('0~9 정수만 카드 값이다', () => {
    expect([0, 9].every(isCardValue)).toBe(true)
    expect([-1, 10, 1.5, '3', null, NaN].some(isCardValue)).toBe(false)
  })
  it('4~6장만 받는다', () => {
    expect(areHandCards([1, 2, 3])).toBe(false)
    expect(areHandCards([1, 2, 3, 4])).toBe(true)
    expect(areHandCards([1, 2, 3, 4, 5, 6, 7])).toBe(false)
    expect(areHandCards([1, 2, 3, 10])).toBe(false)
  })
})

describe('bankerDrawsThird', () => {
  it('뱅커 합계별 드로우 표를 따른다', () => {
    const table: Record<number, number[]> = {
      0: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      2: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      3: [0, 1, 2, 3, 4, 5, 6, 7, 9],
      4: [2, 3, 4, 5, 6, 7],
      5: [4, 5, 6, 7],
      6: [6, 7],
      7: [],
    }
    for (const [total, draws] of Object.entries(table)) {
      for (let third = 0; third < 10; third += 1) {
        expect(bankerDrawsThird(Number(total), third), `${total}/${third}`).toBe(draws.includes(third))
      }
    }
  })
})

describe('readHand', () => {
  it('내추럴은 4장으로 끝난다', () => {
    expect(readHand([4, 1, 5, 2])).toMatchObject({ playerTotal: 9, bankerTotal: 3, winner: 'player' })
    expect(readHand([4, 1, 5, 2, 3])).toBeNull()
  })
  it('둘 다 스탠드면 4장이다', () => {
    expect(readHand([3, 2, 4, 4])).toMatchObject({ playerTotal: 7, bankerTotal: 6, winner: 'player' })
  })
  it('플레이어만 스탠드하고 뱅커가 5 이하면 뱅커가 한 장 받는다', () => {
    expect(readHand([3, 1, 4, 2, 5])).toMatchObject({ playerTotal: 7, bankerTotal: 8, bankerCards: [1, 2, 5], winner: 'banker' })
    expect(readHand([3, 1, 4, 2])).toBeNull()
  })
  it('플레이어가 받고 뱅커가 룰상 서면 5장이다', () => {
    expect(readHand([1, 3, 2, 4, 6])).toMatchObject({ playerCards: [1, 2, 6], bankerCards: [3, 4], winner: 'player' })
  })
  it('플레이어가 받고 뱅커도 룰상 받으면 6장이다', () => {
    expect(readHand([1, 1, 2, 1, 6, 5])).toMatchObject({ playerTotal: 9, bankerTotal: 7, winner: 'player' })
  })
  it('드로우 패턴이 룰에 어긋나면 null이다', () => {
    expect(readHand([1, 3, 2, 4, 6, 5])).toBeNull()
    expect(readHand([1, 1, 2, 1, 6])).toBeNull()
    expect(readHand([1, 2, 3])).toBeNull()
  })
  it('같은 합계는 타이다', () => {
    expect(readHand([4, 4, 4, 4])).toMatchObject({ winner: 'tie' })
  })
})
