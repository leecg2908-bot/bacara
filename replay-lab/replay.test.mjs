// 판독기(engine.mjs)와 계산(logic.js)을 이어서 쓰는 흐름을 본다. 하나만 보는 시험은 각자의 시험 파일에 둔다.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { calibration, findArea, fromBackup, readEvolution } from './engine.mjs'
import { screenOf } from './examples.mjs'
import { additions, checkedRounds, score, timeline } from './logic.js'

const SEQUENCE = 'BPPPBPPPPPBPPBBPTPBBPBBBPPPBPBPBBPPBPBPPPPPB'

describe('원본 보정 기록', () => {
  it('44판의 순서, 근거, 시각을 그대로 기록으로 쓴다', () => {
    const rounds = checkedRounds(JSON.parse(JSON.stringify(calibration)))
    expect(rounds).toEqual(calibration)
    expect(rounds.map((round) => round.outcome).join('')).toBe(SEQUENCE)
    expect(rounds.map((round) => round.evidence)).toEqual([...new Array(10).fill('initial'), ...new Array(34).fill('banner')])
    expect(rounds[43].time).toBe(860.3)
  })

  it('결과 배너로 확인한 34판만 채점하고, 채점할 판은 그 확률에 쓰지 않는다', () => {
    const rows = timeline(calibration)
    const scoreAt = (limit) => score(calibration, rows, limit, 'trend', true)
    expect([10, 11, 44].map((limit) => scoreAt(limit).n)).toEqual([0, 1, 34])
    expect(scoreAt(44).error).toBeCloseTo(0.5416949128675631, 12)
    expect(scoreAt(44).ref).toBeCloseTo(0.5357636861936549, 12)
    for (let index = 10; index < 44; index += 1) {
      expect(rows[index]).toEqual(timeline(calibration.slice(0, index)).at(-1))
    }
  })
})

describe('스코어보드 백업', () => {
  const backup = () => JSON.parse(readFileSync(new URL('./backup.json', import.meta.url), 'utf8'))

  it('슈를 나눠 열고 페어와 출처를 그대로 기록으로 쓴다', () => {
    const shoes = fromBackup(backup()).map((shoe) => checkedRounds(shoe.rounds))
    expect(shoes.map((rounds) => rounds.map((round) => round.outcome).join(''))).toEqual(['PBTBP', 'BBPPPBTB'])
    expect(shoes[1].at(-1)).toMatchObject({ playerPair: true, time: null, evidence: 'confirmed' })
  })

  it('숨긴 슈는 빼고, 다른 버전이나 모르는 결과는 거절한다', () => {
    const hidden = backup()
    hidden.shoes[1].deletedAt = 0
    expect(fromBackup(hidden)).toHaveLength(1)
    expect(() => fromBackup({ ...backup(), v: 2 })).toThrow('형식 또는 버전')
    const broken = backup()
    broken.shoes[0].rounds.rounds[0].w = 'X'
    expect(() => fromBackup(broken)).toThrow('형식 또는 버전')
  })
})

describe('에볼루션 대로 화면', () => {
  it.each([41, 42, 43, 44])('%i판 화면에서 새 판만 추가하고 같은 화면은 다시 넣지 않는다', (count) => {
    const frame = screenOf(count)
    const area = findArea(frame)
    const read = (known) => readEvolution(frame, area, calibration.slice(0, known))
    expect(read(0)).toBe(SEQUENCE.slice(0, count))
    expect(additions(SEQUENCE.slice(0, count), read(count))).toBe('')
    expect(additions(SEQUENCE.slice(0, count - 1), read(count - 1))).toBe(SEQUENCE[count - 1])
    const black = { ...frame, data: new Uint8ClampedArray(frame.data.length) }
    expect(() => readEvolution(black, area, [])).toThrow('화면이 검게')
  })
})
