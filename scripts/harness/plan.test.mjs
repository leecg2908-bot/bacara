import { describe, expect, it } from 'vitest'
import { inScope, planProblems, uncovered } from './plan.mjs'

const task = (id, change = {}) => ({ id, title: id, brief: '할 일', scope: [`src/${id}/`], after: [], verify: ['true'], ...change })

describe('작업 계획 검사', () => {
  it('범위가 겹치지 않는 작업은 함께 돌릴 수 있다', () => expect(planProblems([task('A'), task('B')])).toEqual([]))

  it.each([
    ['폴더 안의 폴더', ['src/'], ['src/core/']],
    ['폴더 안의 파일', ['src/'], ['src/a.ts']],
    ['같은 파일', ['src/a.ts'], ['src/a.ts']],
    ['이름 앞부분', ['src/Card*'], ['src/CardList.tsx']],
  ])('동시에 도는 두 작업의 범위가 겹치면 거절한다: %s', (_name, a, b) => {
    for (const [left, right] of [[a, b], [b, a]]) {
      expect(planProblems([task('A', { scope: left }), task('B', { scope: right })])).toEqual([expect.stringContaining('A와 B')])
    }
  })

  it('이름이 앞부분만 같은 폴더와 파일은 겹친 것이 아니다', () => {
    expect(planProblems([task('A', { scope: ['src/core/'] }), task('B', { scope: ['src/core-extra/', 'src/core.ts'] })])).toEqual([])
  })

  it('겹쳐도 한쪽이 다른 쪽을 기다리면 받는다. 사이에 다른 작업이 있어도 된다', () => {
    const shared = { scope: ['src/'] }
    expect(planProblems([task('A', shared), task('B', { after: ['A'], scope: [], verify: [] }), task('C', { ...shared, after: ['B'] })])).toEqual([])
  })

  it('순환, 없는 작업, 같은 ID, 검증 없는 수정 작업을 거절한다', () => {
    expect(planProblems([task('A', { after: ['B'] }), task('B', { after: ['A'] })])).toHaveLength(2)
    expect(planProblems([task('A', { after: ['Z'] })])).toEqual([expect.stringContaining('Z')])
    expect(planProblems([task('A'), task('A')])).toEqual([expect.stringContaining('두 번')])
    expect(planProblems([task('A', { verify: [] })])).toEqual([expect.stringContaining('검증')])
    expect(planProblems([task('../A')])).toEqual([expect.stringContaining('ID')])
  })

  it('맡은 작업이 없는 파일을 찾는다. 읽기만 하는 범위와 일부러 뺀 범위는 빠진 것이 아니다', () => {
    const tasks = [task('A'), task('B', { scope: [], verify: [], review: ['docs/'] })]
    expect(uncovered(tasks, { 'LICENSES/': '남의 글' }, ['src/A/a.ts', 'docs/x.md', 'LICENSES/MIT', 'src/C/c.ts'])).toEqual(['src/C/c.ts'])
  })

  it('범위의 한 줄이 파일이면 그 파일만 가리킨다', () => {
    expect(inScope(['a.ts'], 'a.tsx')).toBe(false)
    expect(inScope(['src/'], 'src2/a.ts')).toBe(false)
  })
})
