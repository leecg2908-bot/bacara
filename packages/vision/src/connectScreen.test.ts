import type { Round } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { connectScreen } from './connectScreen.ts'
import { look, wide, winnersOf } from './testing/look.ts'
import type { ScreenProfile } from './types.ts'

const ledgerOf = (code: string): Round[] =>
  winnersOf(code).map((winner, index) => ({ id: `r${index}`, winner, playerPair: false, bankerPair: false, source: 'manual', recordedAt: index }))
const see = (code: string, profile?: ScreenProfile) => look(winnersOf(code), profile)
const LONG = 'BPPPBPPPPPBPPBBTPBPBBP'
/** 7판 이상 이어져 그림만으로는 두 순서가 같은 화면 */
const TWIN = `${'B'.repeat(8)}P${'B'.repeat(5)}`
const OTHER_TWIN = `${'B'.repeat(7)}P${'B'.repeat(6)}`

describe('처음 연결할 때 현재 슈와의 관계', () => {
  it('현재 슈가 비어 있으면 화면의 판을 모두 가져온다', () => {
    expect(connectScreen(see(LONG), [], wide)).toEqual({ candidates: [winnersOf(LONG)], relation: 'continues' })
    expect(connectScreen(see(''), [], wide)).toEqual({ candidates: [[]], relation: 'continues' })
  })

  it.each([['', '같은 경우'], ['P', '한 판 많은 경우'], ['PBPBBPP', '여러 판 많은 경우']])('화면이 현재 슈에 %j를 더한 것이면 이어진다 (%s)', (more) => {
    expect(connectScreen(see(LONG + more), ledgerOf(LONG), wide)).toEqual({ candidates: [winnersOf(LONG + more)], relation: 'continues' })
  })

  it('사용자가 한두 판 먼저 입력했으면 이어진다', () => {
    expect(connectScreen(see(LONG), ledgerOf(`${LONG}BP`), wide)).toMatchObject({ relation: 'continues' })
    expect(connectScreen(see(LONG), ledgerOf(`${LONG}BPB`), wide)).toMatchObject({ relation: 'differs' })
  })

  it('앞부분이 다르면 다르다고 하고 화면의 순서를 돌려준다', () => {
    expect(connectScreen(see(LONG), ledgerOf('PPB'), wide)).toEqual({ candidates: [winnersOf(LONG)], relation: 'differs' })
    expect(connectScreen(see(''), ledgerOf('PPB'), wide)).toEqual({ candidates: [[]], relation: 'differs' })
  })

  it('화면만으로 정하지 못하는 순서를 내 기록으로 정한다', () => {
    const twin = { ...see(TWIN), derived: null, askRoad: null }
    expect(connectScreen(twin, [], wide).candidates).toHaveLength(2)
    expect(connectScreen(twin, ledgerOf(TWIN.slice(0, 9)), wide)).toEqual({ candidates: [winnersOf(TWIN)], relation: 'continues' })
    expect(connectScreen(twin, ledgerOf(OTHER_TWIN), wide)).toEqual({ candidates: [winnersOf(OTHER_TWIN)], relation: 'continues' })
  })

  it('이미 밀린 화면은 내 기록과 이어질 때만 연결한다', () => {
    const narrow = { ...wide, columns: 8, derivedColumns: 8 }
    expect(connectScreen(see(LONG, narrow), [], narrow)).toEqual({ candidates: [], problem: 'scrolled' })
    expect(connectScreen(see(LONG, narrow), ledgerOf(LONG.slice(0, -2)), narrow)).toEqual({ candidates: [winnersOf(LONG)], relation: 'continues' })
  })

  it('슈 초반이라 중국점이 비어 있을 때 빈칸 하나를 잘못 읽어도 연결한다', () => {
    const screen = see('BP')
    const stray = { ...screen, derived: { ...screen.derived!, small: [{ col: 2, row: 1, color: 'blue' as const }] } }
    expect(connectScreen(stray, [], wide)).toEqual({ candidates: [winnersOf('BP')], relation: 'continues' })
  })

  it('타이의 자리를 정할 수 없으면 이유를 돌려주고, 내 기록이 있으면 이어 간다', () => {
    const ties = 'BTTTPTTTBTPTB'
    expect(connectScreen(see(ties), [], wide)).toEqual({ candidates: [], problem: 'too-many-ties' })
    expect(connectScreen(see(ties), ledgerOf(ties.slice(0, -1)), wide)).toMatchObject({ relation: 'continues', candidates: [winnersOf(ties)] })
  })

  it('숫자를 못 읽었거나 맞는 순서가 없으면 이유를 돌려준다', () => {
    expect(connectScreen({ ...see(LONG), counts: null }, [], wide)).toEqual({ candidates: [], problem: 'unreadable' })
    const misread = see(LONG)
    expect(connectScreen({ ...misread, cells: misread.cells.slice(1) }, ledgerOf('BPP'), wide)).toEqual({ candidates: [], problem: 'no-match' })
  })
})
