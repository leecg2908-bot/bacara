import type { Shoe } from '@scoreboard/core'

const closed = (shoe: Shoe): Shoe => (shoe.status === 'closed' ? shoe : { ...shoe, status: 'closed' })

/**
 * 저장하지 못한 판은 기록기만 가지고 있다. 기록 중인 슈의 판은 기록기의 것을, 나머지는 저장된 것을 쓴다.
 * 다른 탭이 기록을 이어 갔으면(isOvertaken) 저장된 것이 맞다. 이 탭에만 있는 판은 저장 실패 알림에서 내려받는다.
 */
export function withRecorded(stored: Shoe | undefined, recording: Shoe | null, isOvertaken?: boolean): Shoe | undefined {
  if (!recording) return stored
  // 권한을 넘긴 탭에만 있는 슈다. 지금 기록하는 슈가 아니다.
  if (!stored) return isOvertaken ? closed(recording) : recording
  if (isOvertaken) return stored
  // 저장하지 못한 새 슈가 있으면 앞 슈가 저장소에는 아직 열려 있다. 기록 중인 슈는 하나다.
  if (stored.id !== recording.id) return closed(stored)
  if (stored.rounds === recording.rounds) return stored
  return { ...stored, rounds: recording.rounds, updatedAt: Math.max(stored.updatedAt, recording.updatedAt) }
}

/** 한 번도 저장하지 못한 슈까지 넣은 목록. 새 슈가 맨 위다. */
export function listWithRecorded(stored: readonly Shoe[], recording: Shoe | null, isOvertaken?: boolean): readonly Shoe[] {
  const shown = stored.map((shoe) => withRecorded(shoe, recording, isOvertaken) ?? shoe)
  const unsaved = stored.some((shoe) => shoe.id === recording?.id) ? undefined : withRecorded(undefined, recording, isOvertaken)
  return unsaved ? [unsaved, ...shown] : shown
}
