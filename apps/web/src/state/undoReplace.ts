import type { Round } from '@scoreboard/core'
import { isSameRecord } from './recorder.ts'
import type { Recorder } from './types.ts'

/** 슈의 판을 통째로 바꾼 직후에 부른다. 돌려준 함수는 바꾸기 전 판(before)으로 되돌린다. 그사이 다른 슈로 넘어갔으면 아무것도 하지 않는다. */
export function undoReplace(recorder: Recorder, before: Round[]): () => void {
  const replaced = recorder.getSnapshot().shoe
  return () => {
    const { shoe } = recorder.getSnapshot()
    if (!shoe || !replaced || !isSameRecord(replaced, shoe)) return
    // 그사이에 새 판이 더해졌으면 마지막 변경만 취소해서는 바꾸기 전으로 돌아가지 않는다.
    recorder.dispatch(shoe.rounds === replaced.rounds ? { type: 'undo' } : { type: 'replaceAll', rounds: before })
  }
}
