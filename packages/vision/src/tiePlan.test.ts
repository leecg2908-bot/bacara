import { describe, expect, it } from 'vitest'
import { connectScreen } from './connectScreen.ts'
import { evolutionSpeedMobile } from './profiles/evolutionSpeedMobile.ts'
import { look, wide, winnersOf } from './testing/look.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'
import { completeTies, planTies } from './tiePlan.ts'

const TIES = 'BTTTPTTTBTPTB'
const planOf = (code: string) => planTies(look(winnersOf(code)), wide)!

describe('타이의 자리 묻기', () => {
  it('타이가 표시된 칸과, 그 칸에 적어도 몇 번 나왔는지 알려 준다', () => {
    const plan = planOf(TIES)
    expect(plan.rounds).toEqual(winnersOf('BPBPB'))
    expect(plan.total).toBe(8)
    // 첫 칸의 타이는 첫 결과의 앞과 뒤를 따로 묻는다.
    expect(plan.spots.map(({ after, col, row, winner, known }) => [after, col, row, winner, known])).toEqual([
      [0, 0, 0, 'banker', 0],
      [1, 0, 0, 'banker', 0],
      [2, 1, 0, 'player', 1],
      [3, 2, 0, 'banker', 1],
      [4, 3, 0, 'player', 1],
    ])
  })

  it('자리마다 정한 수가 집계와 같으면 전체 순서를 만든다', () => {
    const plan = planOf(TIES)
    expect(toCode(completeTies(plan, [0, 3, 3, 1, 1])!)).toBe(TIES)
    expect(toCode(completeTies(plan, [1, 0, 1, 5, 1])!)).toBe('TBPTBTTTTTPTB')
  })

  it('모두 정하지 않았거나 타이가 표시된 칸을 비우면 만들지 않는다', () => {
    const plan = planOf(TIES)
    for (const ties of [[0, 3, 3, 1, 0], [0, 3, 3, 1, 2], [0, 0, 4, 2, 2], [0, 4, 3, 0, 1], [0, 3, 3, 1], [0, 3.5, 2.5, 1, 1], [-1, 4, 3, 1, 1]]) {
      expect(completeTies(plan, ties), ties.join()).toBeNull()
    }
  })

  it('초록 기운만 남은 칸도 묻되 비워 둘 수 있다', () => {
    const screen = look(winnersOf(TIES))
    // 둘째 칸(P)의 타이 표시가 흐려졌다.
    const cells = screen.cells.map((cell) => (cell.col === 1 ? { ...cell, tieMark: false, faintTie: true } : cell))
    expect(connectScreen({ ...screen, cells }, [], wide).problem).toBe('too-many-ties')
    const plan = planTies({ ...screen, cells }, wide)!
    expect(plan.spots.map(({ after, known }) => [after, known])).toEqual([[0, 0], [1, 0], [2, 0], [3, 1], [4, 1]])
    expect(toCode(completeTies(plan, [0, 3, 3, 1, 1])!)).toBe(TIES)
    expect(toCode(completeTies(plan, [0, 6, 0, 1, 1])!)).toBe('BTTTTTTPBTPTB')
    // 표시가 있는 첫 칸은 여전히 비울 수 없다.
    expect(completeTies(plan, [0, 0, 6, 1, 1])).toBeNull()
  })

  it('타이 표시가 모두 흐려졌어도 초록 기운이 있는 칸으로 묻는다', () => {
    const screen = look(winnersOf(TIES))
    const cells = screen.cells.map((cell) => (cell.tieMark ? { ...cell, tieMark: false, faintTie: true } : cell))
    const plan = planTies({ ...screen, cells }, wide)!
    expect(toCode(completeTies(plan, [0, 3, 3, 1, 1])!)).toBe(TIES)
  })

  it('집계를 읽지 못했거나 밀렸거나 순서가 둘이면 묻지 않는다', () => {
    expect(planTies({ ...look(winnersOf(TIES)), counts: null }, wide)).toBeNull()
    const narrow = { ...wide, columns: 4 }
    expect(planTies(look(winnersOf(TIES), narrow), narrow)).toBeNull()
    const twisted = { ...look(winnersOf(`BBTBBBBBBP${'B'.repeat(5)}TTTT`)), derived: null, askRoad: null }
    expect(planTies(twisted, wide)).toBeNull()
  })

  it('무작위 3,000슈에서 타이가 많아 막히던 화면은 거의 모두 정답을 만들 수 있고, 정답을 만들 수 없는 것을 묻지 않는다', () => {
    const seed = 21
    const random = seeded(seed)
    let [blocked, refused] = [0, 0]
    for (let shoe = 0; shoe < 3000; shoe += 1) {
      const winners = randomShoe(random)
      const screen = look(winners, evolutionSpeedMobile)
      if (connectScreen(screen, [], evolutionSpeedMobile).problem !== 'too-many-ties') continue
      blocked += 1
      const plan = planTies(screen, evolutionSpeedMobile)
      // 대로 그림에 맞는 순서가 둘인데 중국점의 앞부분이 밀려나 가려낼 수 없다.
      if (!plan) {
        refused += 1
        continue
      }
      const ties = plan.spots.map(({ after }) => {
        let main = 0
        return winners.filter((winner) => (winner === 'tie' ? main === after : (main += 1) < 0)).length
      })
      if (completeTies(plan, ties)?.join() !== winners.join()) expect.fail(`시드 ${seed}, ${shoe}번째 슈: ${toCode(winners)}`)
    }
    expect(blocked).toBeGreaterThan(600)
    expect(refused / blocked).toBeLessThan(0.05)
  }, 60_000)
})
