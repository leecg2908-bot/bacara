import type { Round, Shoe } from '@scoreboard/core'
import { describe, expect, it, vi } from 'vitest'
import type { Recorder } from './types.ts'
import { undoReplace } from './undoReplace.ts'

const BEFORE: Round[] = []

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

  it('새 판이 더해졌으면 바꾸기 전 판으로 되돌린다', () => {
    expect(undoAfter(shoe, { ...shoe, rounds: [...rounds] })).toHaveBeenCalledExactlyOnceWith({ type: 'replaceAll', rounds: BEFORE })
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
