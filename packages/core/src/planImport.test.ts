import { describe, expect, test } from 'vitest'
import { planImport } from './planImport.ts'
import type { Round, Shoe } from './types.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const round = (name: string, patch: Partial<Round> = {}): Round => ({ id: name, winner: 'banker', playerPair: false, bankerPair: false, source: 'manual', recordedAt: 1, ...patch })
const shoe = (n: number, rounds: Round[], patch: Partial<Shoe> = {}): Shoe => ({
  id: id(n), title: '', status: 'closed', rounds, startedAt: 1, updatedAt: 1, revision: 0, schemaVersion: 1, ...patch,
})
const [a, b, c] = [round('a'), round('b'), round('c')]
const actions = (stored: Shoe[], backup: Shoe[]) => planImport(stored, backup).map(({ action }) => action)

describe('백업의 슈마다 할 일', () => {
  test('기기에 없으면 새로 넣는다', () => {
    expect(actions([], [shoe(1, [a, b])])).toEqual(['new'])
    expect(actions([shoe(2, [c])], [shoe(1, [a, b])])).toEqual(['new'])
  })

  test('판이 같으면 이름이나 상태가 달라도 건너뛴다', () => {
    expect(actions([shoe(1, [a, b], { title: '새 이름', status: 'active', revision: 4 })], [shoe(1, [a, b])])).toEqual(['same'])
  })

  test('백업한 뒤에 이어 적었으면 기기의 것이 더 새것이다', () => {
    expect(actions([shoe(1, [a, b, c])], [shoe(1, [a, b])])).toEqual(['same'])
  })

  test('기기의 판이 더 적거나 고친 판이 있으면 사본으로 넣는다', () => {
    expect(actions([shoe(1, [a])], [shoe(1, [a, b])])).toEqual(['copy'])
    expect(actions([shoe(1, [])], [shoe(1, [a, b])])).toEqual(['copy'])
    expect(actions([shoe(1, [round('a', { winner: 'player' }), b])], [shoe(1, [a, b])])).toEqual(['copy'])
    expect(actions([shoe(1, [round('a', { bankerPair: true }), b])], [shoe(1, [a, b])])).toEqual(['copy'])
  })

  test('적힌 카드만 달라도 다른 판으로 보고 사본으로 넣는다', () => {
    const [first, last] = [round('a', { cards: [9, 0, 0, 7] }), round('b', { cards: [4, 1, 5, 2] })]
    expect(actions([shoe(1, [first, last])], [shoe(1, [first, last])])).toEqual(['same'])
    expect(actions([shoe(9, [first, last])], [shoe(1, [first, last])])).toEqual(['same'])
    // 첫 판의 카드가 다를 때와 뒤 판의 카드가 다를 때는 견주는 길이 다르다.
    for (const stored of [
      [a, last],
      [round('a', { cards: [8, 0, 0, 7] }), last],
      [first, b],
      [first, round('b', { cards: [1, 4, 5, 2] })],
    ]) {
      expect(actions([shoe(1, stored)], [shoe(1, [first, last])])).toEqual(['copy'])
      expect(actions([shoe(1, [first, last])], [shoe(1, stored)])).toEqual(['copy'])
    }
  })

  test('동기화가 새 ID의 사본으로 옮긴 슈도 알아본다', () => {
    expect(actions([shoe(9, [a, b], { conflictOf: id(1) })], [shoe(1, [a, b])])).toEqual(['same'])
    // 원래 슈는 다르게 고쳤고, 백업과 같은 사본이 따로 있다.
    expect(actions([shoe(1, [a, c]), shoe(9, [a, b])], [shoe(1, [a, b])])).toEqual(['same'])
  })

  test('지운 슈와 빈 슈는 빼고, 이름만 붙인 슈는 남긴다', () => {
    expect(actions([], [shoe(1, [a], { deletedAt: 5 }), shoe(2, []), shoe(4, [], { title: '   ' }), shoe(3, [], { title: '저녁' })])).toEqual(['new'])
    expect(actions([shoe(3, [], { title: '저녁' })], [shoe(3, [], { title: '저녁' })])).toEqual(['same'])
    // 새 ID로 다시 저장된 이름만 있는 슈도 같은 백업을 다시 고르면 건너뛴다.
    expect(actions([shoe(9, [], { title: '저녁', startedAt: 1 })], [shoe(3, [], { title: '  저녁  ', startedAt: 1 })])).toEqual(['same'])
    // 백업 뒤에 판을 이어 적었으면 건너뛰고, 기기 슈에 이름도 판도 없으면 백업의 이름을 사본으로 남긴다.
    expect(actions([shoe(3, [a], { title: '새 이름' })], [shoe(3, [], { title: '저녁' })])).toEqual(['same'])
    expect(actions([shoe(3, [], { title: '' })], [shoe(3, [], { title: '저녁' })])).toEqual(['copy'])
  })
})
