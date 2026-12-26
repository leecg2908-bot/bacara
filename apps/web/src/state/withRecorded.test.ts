import { expect, it } from 'vitest'
import { shoeOf } from '../testing/fakeServices.ts'
import { listWithRecorded } from './withRecorded.ts'

it('저장하지 못한 판의 카드도 내보낼 목록에 들어간다', () => {
  const stored = shoeOf('P')
  const recording = { ...stored, rounds: [{ ...stored.rounds[0]!, cards: [4, 1, 5, 2] }] }
  expect(listWithRecorded([stored], recording).map((shoe) => shoe.rounds)).toEqual([recording.rounds])
})
