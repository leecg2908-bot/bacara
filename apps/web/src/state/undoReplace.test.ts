import type { Round, Shoe } from '@scoreboard/core'
import { describe, expect, it, vi } from 'vitest'
import type { Recorder } from './types.ts'
import { undoReplace } from './undoReplace.ts'

const BEFORE: Round[] = []

/** 시험용 판 하나 */
const roundOf = (id: string): Round => ({ id, winner: 'banker', playerPair: false, bankerPair: false, source: 'manual', recordedAt: 1 })

/** 판을 바꾼 뒤 지금 열린 슈가 after일 때 되돌리기를 누른다. */
function undoAfter(replaced: Partial<Shoe>, after: Partial<Shoe> | null) {
  let shoe = replaced as Shoe | null
  const dispatch = vi.fn()
  const undo = undoReplace({ getSnapshot: () => ({ shoe }), dispatch } as unknown as Recorder, BEFORE)
  shoe = after as Shoe | null
  undo()
  return dispatch
}

describe('판을 통째로 바꾼 뒤 되돌리기', () => {
  const rounds: Round[] = []
  const shoe = { id: 'a', rounds }

  it('그대로면 마지막 변경을 취소한다', () => {
    expect(undoAfter(shoe, { ...shoe })).toHaveBeenCalledExactlyOnceWith({ type: 'undo' })
  })

  it('판이 그대로인 새 배열이면(동기화 반영) 바꾸기 전 판으로 되돌린다', () => {
    expect(undoAfter(shoe, { ...shoe, rounds: [...rounds] })).toHaveBeenCalledExactlyOnceWith({ type: 'replaceAll', rounds: BEFORE })
  })

  it('이 탭이 이어서 기록만 한 것이면(판 참조 유지) 이어진 판을 빼고 고치기 전으로 돌아간다', () => {
    const kept = [roundOf('r1'), roundOf('r2')]
    expect(undoAfter({ id: 'a', rounds: kept }, { id: 'a', rounds: [...kept, roundOf('r3')] })).toHaveBeenCalledExactlyOnceWith({
      type: 'replaceAll',
      rounds: BEFORE,
    })
  })

  it('동기화가 판을 다시 만들며 이어 붙인 다른 기기의 판은 지우지 않고 되돌린 판 뒤에 남긴다', () => {
    const replaced = { id: 'a', rounds: [roundOf('r1'), roundOf('r2')] }
    const added = roundOf('r3')
    const after = { id: 'a', rounds: [roundOf('r1'), roundOf('r2'), added] }
    expect(undoAfter(replaced, after)).toHaveBeenCalledExactlyOnceWith({ type: 'replaceAll', rounds: [added] })
  })

  it('교체분 자체가 또 바뀌었으면(판 수정·삭제) 덮어쓰지 않는다', () => {
    const replaced = { id: 'a', rounds: [roundOf('r1'), roundOf('r2')] }
    expect(undoAfter(replaced, { id: 'a', rounds: [roundOf('r1')] })).not.toHaveBeenCalled()
    expect(undoAfter(replaced, { id: 'a', rounds: [roundOf('r1'), roundOf('다른판'), roundOf('r3')] })).not.toHaveBeenCalled()
  })

  it('다른 기기가 교체분에 카드만 더했어도 덮어쓰지 않는다', () => {
    const replaced = { id: 'a', rounds: [roundOf('r1')] }
    expect(undoAfter(replaced, { id: 'a', rounds: [{ ...roundOf('r1'), cards: [1, 4, 2, 5] }] })).not.toHaveBeenCalled()
  })

  // 다른 탭과 동시에 바꾸면 이 탭의 기록은 새 번호의 사본으로 이어진다.
  it('충돌로 사본이 됐어도 되돌린다', () => {
    expect(undoAfter(shoe, { ...shoe, id: 'b', conflictOf: 'a' })).toHaveBeenCalledExactlyOnceWith({ type: 'undo' })
  })

  it('다른 슈로 넘어갔거나 열린 슈가 없으면 아무것도 하지 않는다', () => {
    expect(undoAfter(shoe, { ...shoe, id: 'c' })).not.toHaveBeenCalled()
    expect(undoAfter(shoe, { ...shoe, id: 'c', conflictOf: 'x' })).not.toHaveBeenCalled()
    expect(undoAfter(shoe, null)).not.toHaveBeenCalled()
  })
})
