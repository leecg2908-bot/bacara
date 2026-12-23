import type { Round, RoundSource, Winner } from '@scoreboard/core'
import { describe, expect, it } from 'vitest'
import { createReconciler } from './reconcile.ts'
import type { ReconcileAction } from './reconcile.ts'
import { look, wide, winnersOf } from './testing/look.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'
import type { BoardSnapshot, ScreenProfile } from './types.ts'

const FRAME_MS = 500
const ledgerOf = (code: string, source: RoundSource = 'auto'): Round[] =>
  winnersOf(code).map((winner, index) => ({ id: `r${index}`, winner, playerPair: false, bankerPair: false, source, recordedAt: index }))
const see = (code: string, profile?: ScreenProfile) => look(winnersOf(code), profile)

/** 같은 화면을 seconds초 동안 보여 주고 마지막이 아닌 첫 결정(대기와 유지가 아닌 것)을 돌려준다. */
function watch(profile: ScreenProfile = wide) {
  const reconciler = createReconciler(profile)
  let at = 0
  return {
    reconciler,
    show(screen: BoardSnapshot, ledger: Round[], seconds = 1.5): ReconcileAction {
      let action: ReconcileAction = { type: 'wait' }
      for (let frame = 0; frame < seconds * 2; frame += 1) {
        action = reconciler.next(screen, ledger, at)
        at += FRAME_MS
        if (action.type !== 'wait' && action.type !== 'keep') return action
      }
      return action
    },
  }
}
const added = (action: ReconcileAction) => (action.type === 'append' ? toCode(action.rounds.map((round) => round.winner)) : action.type)

describe('안정화', () => {
  it('같은 결과가 세 장 이어져야 정한다', () => {
    const { reconciler } = watch()
    const ledger = ledgerOf('BP')
    expect(reconciler.next(see('BPB'), ledger, 0).type).toBe('wait')
    expect(reconciler.next(see('BPB'), ledger, 500).type).toBe('wait')
    expect(added(reconciler.next(see('BPB'), ledger, 1000))).toBe('B')
  })

  it('중간에 다르게 읽히면 처음부터 다시 센다', () => {
    const { reconciler } = watch()
    const ledger = ledgerOf('BP')
    const types = [see('BPB'), see('BPB'), see('BP'), see('BPB'), see('BPB')].map((screen, index) => reconciler.next(screen, ledger, index * 500).type)
    expect(types).toEqual(['wait', 'wait', 'wait', 'wait', 'wait'])
  })

  it('신뢰도가 낮은 장면은 세지 않는다', () => {
    expect(watch().show({ ...see('BPB'), minConfidence: 0.4 }, ledgerOf('BP')).type).toBe('wait')
  })
})

describe('TRD 6.3 대조 규칙표', () => {
  it('0판을 붙인 후보만 일치하면 아무것도 하지 않는다', () => {
    expect(watch().show(see('BPPTB'), ledgerOf('BPPTB')).type).toBe('keep')
    expect(watch().show(see(''), []).type).toBe('keep')
  })

  it.each([['BPP', 'P'], ['BPPT', 'PT'], ['BPBPB', 'BPB'], ['BPTTT', 'TTT']])('화면이 %s면 빠진 1~3판 %s를 추가한다', (screen, expected) => {
    const ledger = ledgerOf(screen.slice(0, screen.length - expected.length))
    expect(added(watch().show(see(screen), ledger))).toBe(expected)
  })

  it('새 칸의 페어는 최근 세 장의 다수결로 정한다', () => {
    const { reconciler } = watch()
    const plain = see('BPB')
    const paired = { ...plain, cells: plain.cells.map((cell) => (cell.col === 2 ? { ...cell, playerPair: true } : cell)) }
    reconciler.next(paired, ledgerOf('BP'), 0)
    reconciler.next(plain, ledgerOf('BP'), 500)
    expect(reconciler.next(paired, ledgerOf('BP'), 1000)).toEqual({ type: 'append', rounds: [{ winner: 'banker', playerPair: true, bankerPair: false }] })
  })

  it('둘 이상 일치하면 후보를 모두 담아 확인을 요청한다', () => {
    // 집계가 없는 화면에서는 같은 칸에 타이가 몇 번 나왔는지 알 수 없다.
    const noCounts = { ...wide, parts: { main: wide.parts.main! } }
    const screen = { ...see('BPT'), counts: null, derived: null, askRoad: null }
    const action = watch(noCounts).show(screen, ledgerOf('BP'))
    expect(action).toMatchObject({ type: 'hold', reason: 'ambiguous' })
    expect(action.type === 'hold' && action.candidates.map(toCode)).toEqual(['BPT', 'BPTT', 'BPTTT'])
  })

  it.each(['BPPB', 'BPPBB'])('사용자가 먼저 입력해 기록이 1~2판 앞서면(%s) 기다린다', (code) => {
    expect(watch().show(see('BPP'), [...ledgerOf('BPP'), ...ledgerOf(code, 'manual').slice(3)], 20).type).toBe('wait')
  })

  it('가려져서 판 수가 훨씬 적게 읽히면 무시하고 기록을 바꾸지 않는다', () => {
    const covered = see('BPPBPPB')
    const screen = { ...covered, cells: covered.cells.slice(0, 2), counts: null }
    expect(watch().show(screen, ledgerOf('BPPBPPB'), 30).type).toBe('wait')
  })

  it('판 수가 훨씬 적은 화면이 온전하게 계속 보이면 확인을 요청한다', () => {
    const { show } = watch()
    expect(show(see('BP'), ledgerOf('BPPBPPB'), 4).type).toBe('wait')
    expect(show(see('BP'), ledgerOf('BPPBPPB'), 5)).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })

  it('일치하는 후보가 없으면 다시 읽고 5초 이어지면 확인을 요청한다', () => {
    const { show } = watch()
    const ledger = ledgerOf('BPPB')
    expect(show(see('BPBB'), ledger, 4).type).toBe('wait')
    expect(show(see('BPBB'), ledger, 5)).toMatchObject({
      type: 'hold',
      reason: 'mismatch',
      candidates: [winnersOf('BPBB')],
      diff: [{ index: 2, onScreen: { winner: 'banker' }, inLedger: { id: 'r2', winner: 'player' } }],
    })
  })

  it('잠깐 다르게 읽혔다가 맞으면 확인을 요청하지 않는다', () => {
    const { show } = watch()
    const ledger = ledgerOf('BPPB')
    for (let round = 0; round < 5; round += 1) {
      expect(show(see('BPBB'), ledger, 3).type).toBe('wait')
      expect(show(see('BPPB'), ledger, 2).type).toBe('keep')
    }
  })

  it('가려진 시간은 다르게 읽힌 시간에 넣지 않는다', () => {
    const { show } = watch()
    const ledger = ledgerOf('BPPB')
    expect(show(see('BPBB'), ledger, 2).type).toBe('wait')
    expect(show({ ...see('BPBB'), counts: null }, ledger, 8).type).toBe('wait')
    expect(show(see('BPBB'), ledger, 4).type).toBe('wait')
    expect(show(see('BPBB'), ledger, 4).type).toBe('hold')
  })

  it('4판 이상 차이 나면 확인을 요청한다', () => {
    expect(watch().show(see('BPPBPB'), ledgerOf('BP'))).toMatchObject({
      type: 'hold', reason: 'gap-too-large', candidates: [winnersOf('BPPBPB')], diff: [{ index: 2 }, { index: 3 }, { index: 4 }, { index: 5 }],
    })
  })

  it('빈 로드 판이 5초 이어지면 새 슈를 시작한다', () => {
    const { show } = watch()
    expect(show(see(''), ledgerOf('BPPB'), 4).type).toBe('wait')
    expect(show(see(''), ledgerOf('BPPB'), 3).type).toBe('new-shoe')
  })

  it('빈 화면이 잠깐 보인 것으로는 새 슈를 시작하지 않는다', () => {
    const { show } = watch()
    for (let round = 0; round < 4; round += 1) {
      expect(show(see(''), ledgerOf('BPPB'), 3).type).toBe('wait')
      expect(show(see('BPPB'), ledgerOf('BPPB'), 2).type).toBe('keep')
    }
    // 집계를 못 읽은 빈 화면은 가려진 것일 수 있다.
    expect(show({ ...see(''), counts: null }, ledgerOf('BPPB'), 30).type).toBe('wait')
  })
})

describe('자동으로 기록한 판', () => {
  it('다음 화면에서 다르게 읽히면 5초를 기다리지 않고 확인을 요청한다', () => {
    const { show } = watch()
    expect(added(show(see('BPB'), ledgerOf('BP')))).toBe('B')
    expect(show(see('BPP'), ledgerOf('BPB'))).toMatchObject({ type: 'hold', reason: 'mismatch', diff: [{ index: 2 }] })
  })

  it('승패는 같고 중국점만 잠깐 다르면 묻지 않는다', () => {
    const { show } = watch()
    const code = 'BPPBPBBPPPBPBBP'
    show(see(code), ledgerOf(code.slice(0, -1)))
    const redrawing = { ...see(code), derived: { eye: [], small: [], cockroach: [] } }
    expect(show(redrawing, ledgerOf(code), 3).type).toBe('wait')
    expect(show(see(code), ledgerOf(code)).type).toBe('keep')
    expect(show(redrawing, ledgerOf(code), 7)).toMatchObject({ type: 'hold', diff: [] })
  })

  it('다음 화면에서 사라지면 확인을 요청한다', () => {
    const { show } = watch()
    show(see('BPB'), ledgerOf('BP'))
    expect(show(see('BP'), ledgerOf('BPB'))).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })

  it('사용자가 되돌린 판을 말없이 다시 넣지 않는다', () => {
    const { show } = watch()
    show(see('BPB'), ledgerOf('BP'))
    show(see('BPB'), ledgerOf('BPB'))
    expect(show(see('BPB'), ledgerOf('BP'))).toMatchObject({ type: 'hold', reason: 'mismatch', diff: [{ index: 2, inLedger: null }] })
  })
})

it('신뢰도가 낮은 채로 판 수가 달라진 화면이 이어지면 이유를 구분해 확인을 요청한다', () => {
  const { show } = watch()
  const dim = { ...see('BPB'), minConfidence: 0.5 }
  expect(show(dim, ledgerOf('BP'), 4).type).toBe('wait')
  expect(show(dim, ledgerOf('BP'), 5)).toMatchObject({ type: 'hold', reason: 'low-confidence' })
})

it('밀린 대로에서도 이어서 기록한다', () => {
  const narrow = { ...wide, columns: 10, derivedColumns: 10 }
  const code = 'BP'.repeat(12)
  expect(added(watch(narrow).show(see(`${code}BB`, narrow), ledgerOf(code)))).toBe('BB')
})

describe('무작위 누락 시험', () => {
  /** 화면을 1~most판씩 건너뛰며 보여 주고 기록을 정답과 비교한다. */
  function play(seed: number, shoes: number, errorRate: number, most = 3) {
    const random = seeded(seed)
    const result = { rounds: 0, wrong: 0, holds: 0, unfair: 0, sample: '' }
    for (let shoe = 0; shoe < shoes; shoe += 1) {
      const answer = randomShoe(random)
      const { reconciler } = watch()
      let ledger: Round[] = []
      let at = 0
      for (let position = 0; position < answer.length && ledger.length <= position; ) {
        position = Math.min(answer.length, position + 1 + Math.floor(random() * most))
        const clean = look(answer.slice(0, position))
        let held = false
        for (let frame = 0; frame < 14 && !held; frame += 1) {
          const screen = errorRate === 0 ? clean : blur(clean, errorRate, random)
          const action = reconciler.next(screen, ledger, at)
          at += FRAME_MS
          if (action.type === 'append') {
            ledger = [...ledger, ...action.rounds.map((round, index): Round => ({ ...round, id: `r${ledger.length + index}`, source: 'auto', recordedAt: at }))]
          }
          held = action.type === 'hold'
          // 정답이 후보에 없거나, 그림이 구분되는데 물으면 잘못이다.
          if (action.type === 'hold' && !(action.reason === 'ambiguous' && action.candidates.some((one) => one.join() === answer.slice(0, position).join()))) result.unfair += 1
        }
        if (held) result.holds += 1
        if (held || ledger.length < position) {
          // 사용자가 화면을 보고 바로잡았다고 본다.
          ledger = answer.slice(0, position).map((winner, index) => ({ id: `r${index}`, winner, playerPair: false, bankerPair: false, source: 'confirmed', recordedAt: at }))
          reconciler.reset()
        }
        const wrong = ledger.filter((round, index) => round.winner !== answer[index]).length
        if (wrong > 0) {
          result.wrong += wrong
          result.sample ||= `시드 ${seed}, ${shoe}번째 슈 ${position}판째: ${toCode(answer)}`
          break
        }
      }
      result.rounds += answer.length
    }
    return result
  }

  function blur(screen: BoardSnapshot, rate: number, random: () => number): BoardSnapshot {
    const cells = screen.cells.flatMap((cell) => {
      if (random() >= rate) return [cell]
      if (random() < 1 / 3) return []
      return [random() < 0.5 ? { ...cell, winner: cell.winner === 'banker' ? ('player' as Winner) : ('banker' as Winner) } : { ...cell, tieMark: !cell.tieMark }]
    })
    return { ...screen, cells }
  }

  it('한 판씩 놓치지 않고 보면 모두 맞게 기록하고 묻지 않는다', () => {
    const result = play(30, 60, 0, 1)
    expect(result.wrong, result.sample).toBe(0)
    expect(result.holds).toBe(0)
  }, 60_000)

  it('1~3판을 놓쳐도 잘못 기록하지 않고, 그림이 같을 때만 묻는다', () => {
    const result = play(31, 100, 0)
    expect(result.wrong, result.sample).toBe(0)
    expect(result.unfair).toBe(0)
    // 첫 결과와 타이를 함께 놓치면 BT와 TB의 그림이 같다.
    expect(result.holds / result.rounds).toBeLessThan(0.005)
  }, 60_000)

  it('칸을 0.2%씩 틀려도 잘못 기록한 판이 없다', () => {
    const result = play(32, 60, 0.002)
    expect(result.wrong, result.sample).toBe(0)
    expect(result.holds / result.rounds).toBeLessThan(0.01)
  }, 60_000)
})
