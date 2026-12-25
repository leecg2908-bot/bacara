import { encodeRounds } from '@scoreboard/core'
import type { Round } from '@scoreboard/core'
import { isSameRecord } from './recorder.ts'
import type { Recorder } from './types.ts'

const encoded = (rounds: readonly Round[]) => JSON.stringify(encodeRounds(rounds))

/** 교체 뒤에 이어 적힌 판. 교체분이 그대로 앞에 남아 있지 않으면 null. */
function addedSince(replaced: readonly Round[], current: readonly Round[]): Round[] | null {
  if (current.length < replaced.length) return null
  if (encoded(current.slice(0, replaced.length)) !== encoded(replaced)) return null
  return current.slice(replaced.length)
}

/** 슈의 판을 통째로 바꾼 직후에 부른다. 돌려준 함수는 바꾸기 전 판(before)으로 되돌린다. 그사이 다른 슈로 넘어갔으면 아무것도 하지 않는다. */
export function undoReplace(recorder: Recorder, before: Round[]): () => void {
  const replaced = recorder.getSnapshot().shoe
  return () => {
    const { shoe } = recorder.getSnapshot()
    if (!shoe || !replaced || !isSameRecord(replaced, shoe)) return
    if (shoe.rounds === replaced.rounds) return void recorder.dispatch({ type: 'undo' })
    // 이 탭이 이어서 기록만 한 것이면(판 참조가 그대로) 고치기 전으로 돌아간다. 이어진 판은 자동 인식이 화면에서 다시 읽는다.
    const isLocalTail = shoe.rounds.length >= replaced.rounds.length && replaced.rounds.every((round, index) => shoe.rounds[index] === round)
    if (isLocalTail) return void recorder.dispatch({ type: 'replaceAll', rounds: before })
    // 동기화가 판을 다시 만들었다(참조 교체). 다른 기기가 이어 붙인 판은 화면에 없어 다시 읽을 수 없으니, 지우지 않고 되돌린 판 뒤에 남긴다.
    const added = addedSince(replaced.rounds, shoe.rounds)
    // 이어 붙인 것이 아니라 교체분 자체가 또 바뀌었으면(판 수정·삭제) 무엇이 남아야 하는지 알 수 없어 덮어쓰지 않는다.
    if (added !== null) recorder.dispatch({ type: 'replaceAll', rounds: [...before, ...added] })
  }
}
