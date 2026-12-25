// check.mjs는 package.json의 check:* 접두사를 동적으로 모아 게이트를 만든다.
// 스크립트 이름의 오타 하나로 검사가 게이트에서 조용히 빠지지 않게 목록을 고정해 둔다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'))

describe('check 게이트 구성', () => {
  it('check:* 검사 목록이 기대와 같다. 검사를 더하거나 빼면 이 목록도 함께 고친다', () => {
    const gates = Object.keys(scripts).filter((name) => name.startsWith('check:'))
    expect(gates.sort()).toEqual(['check:architecture', 'check:functions', 'check:licenses'])
  })

  it('check.mjs가 이름으로 부르는 고정 게이트 네 가지가 모두 정의돼 있다', () => {
    for (const name of ['typecheck', 'lint', 'test', 'build']) expect(scripts[name], name).toBeDefined()
  })
})
