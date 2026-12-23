import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gateProblems } from './check-p0-gate.mjs'

const result = (change = {}) => {
  const values = { d02: 'approved', pc_capture: 'pass', android_capture: 'pass', recent_footage: 'pass', ...change }
  return `---\n${Object.entries(values).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n\n# 결과\n`
}

describe('P3 시작 조건', () => {
  it('네 값이 모두 맞으면 통과한다', () => expect(gateProblems(result())).toEqual([]))

  it.each(['d02', 'pc_capture', 'android_capture', 'recent_footage'])('%s가 다르거나 없으면 그 값을 알린다', (key) => {
    for (const value of ['pending', 'fail', 'PASS', 'pass?', '', null]) {
      expect(gateProblems(result({ [key]: value })), String(value)).toEqual([expect.stringContaining(key)])
    }
  })

  it('승인과 통과를 서로 바꿔 쓸 수 없다', () => {
    expect(gateProblems(result({ d02: 'pass' }))).toHaveLength(1)
    expect(gateProblems(result({ pc_capture: 'approved' }))).toHaveLength(1)
  })

  it('머리말 밖의 글이나 두 번 적은 값은 인정하지 않는다', () => {
    expect(gateProblems(`${result({ pc_capture: 'pending' })}\npc_capture: pass\n`)).toEqual([expect.stringContaining('pc_capture')])
    expect(gateProblems(result().replace('---\n\n', 'pc_capture: pending\n---\n\n'))).toEqual([expect.stringContaining('pc_capture')])
    expect(gateProblems('# 머리말 없음\nd02: approved')).toHaveLength(4)
  })

  it('실제 결과 문서를 읽을 수 있다', () => {
    const text = readFileSync(join(import.meta.dirname, '../docs/validation/p0-result.md'), 'utf8')
    for (const key of ['d02', 'pc_capture', 'android_capture', 'recent_footage']) expect(text).toMatch(new RegExp(`^${key}: \\w+$`, 'm'))
  })
})
