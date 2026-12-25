import { describe, expect, it } from 'vitest'
import { checkCandidates, firstCandidates } from './crossCheck.ts'
import { look, wide, winnersOf } from './testing/look.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'
import type { BoardSnapshot } from './types.ts'

const AMBIGUOUS = winnersOf(`${'B'.repeat(8)}P${'B'.repeat(5)}`)

describe('후보를 화면과 비교', () => {
  it('화면과 같은 후보만 남긴다', () => {
    const right = winnersOf('BPPTB')
    const result = checkCandidates([right, winnersOf('BPPBT'), winnersOf('BPPB')], look(right), wide)
    expect(result).toMatchObject({ status: 'verified', candidates: [right] })
  })

  it('집계나 중국점이 없는 화면은 검산 못 함으로 구분한다', () => {
    const right = winnersOf('BPPB')
    const bare = { ...look(right), counts: null, derived: null, askRoad: null }
    expect(checkCandidates([right], bare, wide)).toMatchObject({ status: 'unchecked', candidates: [right] })
    expect(checkCandidates([right], { ...bare, counts: look(right).counts }, wide).status).toBe('verified')
  })

  it('남은 후보가 둘 이상이면 모두 돌려주고 하나도 없으면 비운다', () => {
    const screen = { ...look(AMBIGUOUS), derived: null, askRoad: null }
    const other = winnersOf(`${'B'.repeat(7)}P${'B'.repeat(6)}`)
    expect(checkCandidates([AMBIGUOUS, other], screen, wide)).toMatchObject({ status: 'ambiguous', candidates: [AMBIGUOUS, other] })
    expect(checkCandidates([winnersOf('BP')], screen, wide)).toMatchObject({ status: 'none', candidates: [] })
  })

  it('중국점 한두 칸이나 問路를 잘못 읽은 것으로는 맞는 후보를 버리지 않는다', () => {
    const right = winnersOf('BPPBPBBPPPBPBBPB')
    const screen = look(right)
    const oneWrong = { ...screen, derived: { ...screen.derived!, cockroach: screen.derived!.cockroach.slice(1) }, askRoad: look(winnersOf('BPB')).askRoad }
    expect(checkCandidates([right], oneWrong, wide)).toMatchObject({ status: 'verified', candidates: [right] })
    const broken = { ...screen, derived: look(winnersOf('BBBBPPPPBBBBPPPP')).derived }
    expect(checkCandidates([right], broken, wide).status).toBe('none')
  })

  it('중국점이 아직 비는 슈 초반에는 빈칸 하나를 잘못 읽어도 맞는 후보를 버리지 않는다', () => {
    const right = winnersOf('BP')
    const screen = look(right)
    const stray = [{ col: 3, row: 0, color: 'red' as const }]
    expect(checkCandidates([right], { ...screen, derived: { ...screen.derived!, eye: stray } }, wide)).toMatchObject({ status: 'verified', candidates: [right] })
    // 빈 로드 판도 같다.
    const empty = look([])
    expect(checkCandidates([[]], { ...empty, derived: { ...empty.derived!, small: stray } }, wide)).toMatchObject({ status: 'verified', candidates: [[]] })
    // 봐주는 것은 한 칸까지다.
    const two = [...stray, { col: 4, row: 0, color: 'blue' as const }]
    expect(checkCandidates([right], { ...screen, derived: { ...screen.derived!, eye: two } }, wide).status).toBe('none')
  })

  it('빈 그림을 봐줘도 큰 판의 기준은 그대로 엄격하다', () => {
    const right = winnersOf('BPPBPBBPPPBPBBPB')
    const screen = look(right)
    const eye = screen.derived!.eye
    // DERIVED_TOLERANCE(15%)를 올림한 수까지만 넘어간다.
    const allowed = Math.ceil(eye.length * 0.15)
    const flip = (count: number) =>
      eye.map((cell, index) => (index < count ? { ...cell, color: cell.color === 'red' ? ('blue' as const) : ('red' as const) } : cell))
    expect(checkCandidates([right], { ...screen, derived: { ...screen.derived!, eye: flip(allowed) } }, wide).status).toBe('verified')
    expect(checkCandidates([right], { ...screen, derived: { ...screen.derived!, eye: flip(allowed + 1) } }, wide).status).toBe('none')
  })

  it('밀린 중국점은 보이는 열만 비교한다', () => {
    const narrow = { ...wide, derivedColumns: 8 }
    const right = winnersOf('BPBPPBBPBPPPBPBBPBPBPPBPBBBPBP')
    expect(checkCandidates([right], look(right, narrow), narrow)).toMatchObject({ status: 'verified', candidates: [right] })
  })

  it('밀린 중국점이 짐작한 것보다 한 열 더 밀려 있어도 맞는 후보를 버리지 않는다', () => {
    const narrow = { ...wide, derivedColumns: 8 }
    const right = winnersOf('BPBPPBBPBPPPBPBBPBPBPPBPBBBPBP')
    const screen = look(right, narrow)
    const eye = screen.derived!.eye.filter((cell) => cell.col > 0).map((cell) => ({ ...cell, col: cell.col - 1 }))
    expect(checkCandidates([right], { ...screen, derived: { ...screen.derived!, eye } }, narrow)).toMatchObject({ status: 'verified', candidates: [right] })
  })

  it('후보가 기대하는 타이 칸의 표시가 흐려져도 초록 기운이 있으면 버리지 않는다', () => {
    const right = winnersOf('BPTPB')
    const screen = look(right)
    const faded = screen.cells.map((cell) => (cell.tieMark ? { ...cell, tieMark: false, faintTie: true } : cell))
    expect(checkCandidates([right], { ...screen, cells: faded }, wide)).toMatchObject({ status: 'verified', candidates: [right] })
    // 초록 기운도 없으면 타이가 놓일 수 없는 그림이므로 버린다.
    const bare = screen.cells.map((cell) => (cell.tieMark ? { ...cell, tieMark: false } : cell))
    expect(checkCandidates([right], { ...screen, cells: bare }, wide)).toMatchObject({ status: 'none', candidates: [] })
  })
})

describe('처음 연결', () => {
  it('빈 로드 판은 0판이다', () => {
    expect(firstCandidates(look([]), wide)).toEqual({ ok: true, status: 'verified', candidates: [[]] })
  })

  it('그림이 같은 두 순서를 중국점으로 가려낸다', () => {
    expect(firstCandidates({ ...look(AMBIGUOUS), derived: null, askRoad: null }, wide)).toMatchObject({ ok: true, status: 'ambiguous' })
    expect(firstCandidates(look(AMBIGUOUS), wide)).toMatchObject({ ok: true, status: 'verified', candidates: [AMBIGUOUS] })
  })

  it('타이 표시가 있는 칸 수와 타이 횟수가 같으면 표시마다 한 판으로 본다', () => {
    const winners = winnersOf('BPTPPTB')
    expect(firstCandidates(look(winners), wide)).toMatchObject({ ok: true, candidates: [winners] })
  })

  it('타이 횟수가 더 많으면 놓일 수 있는 자리를 모두 돌려준다', () => {
    const result = firstCandidates(look(winnersOf('BPTTBT')), wide)
    expect(result.ok && result.candidates.map(toCode).sort()).toEqual(['BPTTBT', 'BPTBTT'].sort())
    expect(result).toMatchObject({ status: 'ambiguous' })
  })

  it('타이 횟수가 표시보다 많으면 초록 기운 칸도 타이 자리로 참작한다', () => {
    const winners = winnersOf('BPTTB')
    const screen = look(winners)
    // 첫 칸(B)에 초록 기운: 거기서 타이가 흐려졌을 수도, P 칸에 둘이 쌓였을 수도 있다.
    const cells = screen.cells.map((cell) => (cell.col === 0 ? { ...cell, faintTie: true } : cell))
    const result = firstCandidates({ ...screen, cells }, wide)
    expect(result.ok && result.candidates.map(toCode).sort()).toEqual(['BPTTB', 'BTPTB', 'TBPTB'].sort())
    expect(result).toMatchObject({ status: 'ambiguous' })
  })

  it('타이가 모두 표시돼 있으면 초록 기운 칸이 있어도 자리를 늘리지 않는다', () => {
    const winners = winnersOf('BPTPB')
    const screen = look(winners)
    const cells = screen.cells.map((cell) => (cell.col === 0 ? { ...cell, faintTie: true } : cell))
    expect(firstCandidates({ ...screen, cells }, wide)).toMatchObject({ ok: true, status: 'verified', candidates: [winners] })
  })

  it('첫 칸의 타이는 첫 결과 앞에 나왔을 수도 있으므로 둘 다 돌려준다', () => {
    const result = firstCandidates(look(winnersOf('TBPP')), wide)
    expect(result.ok && result.candidates.map(toCode).sort()).toEqual(['BTPP', 'TBPP'])
  })

  it('첫 결과 전에 타이만 나온 화면은 타이 횟수로 정한다', () => {
    expect(firstCandidates(look(winnersOf('TT')), wide)).toMatchObject({ ok: true, candidates: [winnersOf('TT')] })
  })

  it('타이 자리가 너무 많으면 고르게 하지 않고 실패로 돌려준다', () => {
    const winners = winnersOf('BTPTBTPTBTPTTTT')
    expect(firstCandidates(look(winners), wide)).toEqual({ ok: false, reason: 'too-many-ties' })
  })

  it('줄의 순서까지 둘이라 후보가 여섯을 넘어도 고르게 하지 않는다', () => {
    const winners = winnersOf(`BBTBBBBBBP${'B'.repeat(5)}TTTT`)
    const screen = { ...look(winners), derived: null, askRoad: null }
    expect(firstCandidates(screen, wide)).toEqual({ ok: false, reason: 'too-many-ties' })
    // 중국점으로 순서가 하나가 되면 고를 수 있다.
    const result = firstCandidates(look(winners), wide)
    expect(result).toMatchObject({ ok: true, status: 'ambiguous' })
    expect(result.ok && result.candidates.length).toBe(4)
  })

  it('집계가 있는 화면에서 숫자를 못 읽었으면 연결하지 않는다', () => {
    expect(firstCandidates({ ...look(winnersOf('BPTTB')), counts: null }, wide)).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('밀린 대로에는 처음 연결할 수 없다', () => {
    const narrow = { ...wide, columns: 10 }
    expect(firstCandidates(look(winnersOf('BP'.repeat(12)), narrow), narrow)).toEqual({ ok: false, reason: 'scrolled' })
  })
})

describe('무작위 6,000슈', () => {
  it('타이가 섞여도 후보를 냈다면 정답이 그 안에 있다', () => {
    const seed = 5
    const random = seeded(seed)
    let answered = 0
    for (let shoe = 0; shoe < 6000; shoe += 1) {
      const winners = randomShoe(random).slice(0, 1 + Math.floor(random() * 85))
      const result = firstCandidates(look(winners), wide)
      if (!result.ok) {
        expect(result.reason).toBe('too-many-ties')
        continue
      }
      answered += 1
      if (!result.candidates.some((candidate) => candidate.join() === winners.join())) expect.fail(`시드 ${seed}, ${shoe}번째 슈: ${toCode(winners)}`)
    }
    expect(answered).toBeGreaterThan(4000)
  }, 60_000)

  it('중국점 3개를 함께 보면 처음 연결의 순서가 하나로 정해진다', () => {
    const seed = 7
    const random = seeded(seed)
    for (let shoe = 0; shoe < 6000; shoe += 1) {
      const winners = randomShoe(random, 0)
      const result = firstCandidates({ ...look(winners), askRoad: null }, wide)
      if (!result.ok || result.candidates.length !== 1 || result.candidates[0]?.join() !== winners.join()) {
        expect.fail(`시드 ${seed}, ${shoe}번째 슈: ${toCode(winners)}`)
      }
    }
  }, 60_000)

  it('복원한 기록에서 한 판을 바꾸면 검산이 잡아낸다', () => {
    const seed = 11
    const random = seeded(seed)
    const caught = { all: 0, counts: 0, derived: 0 }
    const shoes = 6000
    for (let shoe = 0; shoe < shoes; shoe += 1) {
      const winners = randomShoe(random)
      const index = Math.floor(random() * winners.length)
      const others = (['banker', 'player', 'tie'] as const).filter((winner) => winner !== winners[index])
      const changed = winners.with(index, others[Math.floor(random() * 2)] ?? 'tie')
      const screen = look(winners)
      const missed = (part: Partial<BoardSnapshot>) => checkCandidates([changed], { ...screen, ...part }, wide, { ignoreMain: true }).candidates.length > 0
      if (!missed({})) caught.all += 1
      if (!missed({ derived: null, askRoad: null })) caught.counts += 1
      if (!missed({ counts: null, askRoad: null })) caught.derived += 1
    }
    const rate = (count: number) => `${((100 * count) / shoes).toFixed(1)}%`
    console.info(`한 판을 바꿨을 때 대로를 빼고 잡아낸 비율: 집계 ${rate(caught.counts)}, 중국점 ${rate(caught.derived)}, 함께 ${rate(caught.all)}`)
    // 한 판의 결과가 바뀌면 B/P/T 횟수 중 두 개가 반드시 달라진다.
    expect(caught.all).toBe(shoes)
  }, 60_000)
})
