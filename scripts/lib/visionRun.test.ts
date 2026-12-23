import { describe, expect, it } from 'vitest'
import { look, wide, winnersOf } from '../../packages/vision/src/testing/look.ts'
import { record } from './visionRun.ts'

/** 화면에 나온 판과 보여 준 장면 수. 0.5초에 한 장씩 읽는다. */
const show = (...screens: Array<[code: string, frames: number]>) =>
  screens.flatMap(([code, frames]) => Array.from({ length: frames }, () => look(winnersOf(code)))).map((board, index) => ({ at: index / 2, board }))
const truthOf = (code: string, weak: number[] = []) => ({
  rounds: winnersOf(code).map((winner, index) => ({ index: index + 1, winner, playerPair: false, bankerPair: false, resultAt: null, verified: !weak.includes(index + 1) })),
})

describe('녹화 영상의 자동 기록을 정답과 비교하기', () => {
  it('맞게 적은 판을 세고, 연결할 때 이미 있던 판은 세지 않는다', () => {
    expect(record(show(['BPB', 5], ['BPBP', 5], ['BPBPP', 5]), truthOf('BPBPP'), wide)).toMatchObject({ connected: 3, automatic: 2, wrong: [], missing: 0, holds: [] })
  })

  it('틀리게 적은 판은 뒤에 확인 요청에서 바로잡혀도 틀린 판으로 남는다', () => {
    const result = record(show(['BPB', 5], ['BPBB', 5], ['BPBP', 40], ['BPBPP', 5]), truthOf('BPBPP'), wide)
    expect(result.holds.length).toBeGreaterThan(0)
    expect(result).toMatchObject({ automatic: 2, wrong: [4], missing: 0 })
  })

  it('나오지 않은 판을 더 적으면 틀린 판이다', () => {
    expect(record(show(['BPB', 5], ['BPBP', 5], ['BPBPB', 5]), truthOf('BPBP'), wide)).toMatchObject({ automatic: 2, wrong: [5] })
  })

  it('결과 배너로 확인하지 못한 판은 맞았는지 따지지 않는다', () => {
    expect(record(show(['BPB', 5], ['BPBP', 5], ['BPBPP', 5]), truthOf('BPBPP', [4]), wide)).toMatchObject({ automatic: 1, wrong: [] })
  })
})
