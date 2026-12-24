import type { Shoe } from '@scoreboard/core'

/** 저장하지 못한 판은 기록기만 가지고 있다. 기록 중인 슈의 판은 기록기의 것을, 나머지는 저장된 것을 쓴다. */
export function withRecorded(stored: Shoe | undefined, recording: Shoe | null): Shoe | undefined {
  if (!recording || (stored && stored.id !== recording.id)) return stored
  if (!stored) return recording
  if (stored.rounds === recording.rounds) return stored
  return { ...stored, rounds: recording.rounds, updatedAt: Math.max(stored.updatedAt, recording.updatedAt) }
}

/** 한 번도 저장하지 못한 슈까지 넣은 목록. 새 슈가 맨 위다. */
export function listWithRecorded(stored: readonly Shoe[], recording: Shoe | null): readonly Shoe[] {
  if (!recording) return stored
  if (!stored.some((shoe) => shoe.id === recording.id)) return [recording, ...stored]
  return stored.map((shoe) => withRecorded(shoe, recording) ?? shoe)
}
