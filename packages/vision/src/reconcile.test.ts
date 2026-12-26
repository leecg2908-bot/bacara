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

  it('타이를 더할 때 같은 칸에 있던 판의 페어를 타이에 붙이지 않는다', () => {
    const screen = see('BPBT')
    const paired = { ...screen, cells: screen.cells.map((cell) => (cell.col === 2 ? { ...cell, playerPair: true } : cell)) }
    expect(watch().show(paired, ledgerOf('BPB'))).toEqual({ type: 'append', rounds: [{ winner: 'tie', playerPair: false, bankerPair: false }] })
  })

  it.each([
    ['판과 타이가 한꺼번에 나오면', 'BPBT', 'BP', 2],
    ['첫 결과 전의 타이가 첫 판의 칸으로 옮겨지면', 'TB', 'T', 0],
  ])('%s 페어가 어느 판의 것인지 몰라 비워 둔다', (_, screen, ledger, col) => {
    const board = see(screen)
    const paired = { ...board, cells: board.cells.map((cell) => (cell.col === col ? { ...cell, playerPair: true, bankerPair: true } : cell)) }
    const action = watch().show(paired, ledgerOf(ledger))
    expect(added(action)).toBe(screen.slice(ledger.length))
    expect(action.type === 'append' && action.rounds.some((round) => round.playerPair || round.bankerPair)).toBe(false)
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
    expect(watch().show(see('BPP'), [...ledgerOf('BPP'), ...ledgerOf(code, 'manual').slice(3)], 20)).toEqual({ type: 'wait', isLate: true })
  })

  it('먼저 입력했어도 화면이 기록의 앞부분과 다르면 기다리지 않고 묻는다', () => {
    const { show } = watch()
    const ledger = [...ledgerOf('BPP'), ...ledgerOf('BPPB', 'manual').slice(3)]
    expect(show(see('BPB'), ledger, 4).type).toBe('wait')
    expect(show(see('BPB'), ledger, 5)).toMatchObject({ type: 'hold', reason: 'mismatch', diff: [{ index: 2 }, { index: 3 }] })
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
    const { show, reconciler } = watch()
    reconciler.agree(ledgerOf('BPPB'))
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

})

describe('사용자가 지운 판', () => {
  const ledger = ledgerOf('BPB')

  it('화면에 그대로 있으면 다시 넣지 않고 바로 묻는다', () => {
    const { show, reconciler } = watch()
    reconciler.agree(ledger)
    expect(show(see('BPB'), ledger.slice(0, 2))).toMatchObject({
      type: 'hold', reason: 'mismatch', candidates: [winnersOf('BPB')], diff: [{ index: 2, inLedger: null }],
    })
  })

  it('화면에 다음 판이 나와도 다시 넣지 않는다', () => {
    const { show, reconciler } = watch()
    reconciler.agree(ledger)
    expect(show(see('BPB'), ledger.slice(0, 2), 1).type).toBe('wait')
    expect(show(see('BPBP'), ledger.slice(0, 2))).toMatchObject({ type: 'hold', reason: 'mismatch', diff: [{ index: 2 }, { index: 3 }] })
  })

  it('이어진 줄의 가운데 판을 지워도 같다', () => {
    const { show, reconciler } = watch()
    const run = ledgerOf('BPP')
    reconciler.agree(run)
    expect(show(see('BPPB'), [run[0]!, run[2]!])).toMatchObject({ type: 'hold', reason: 'mismatch', candidates: [winnersOf('BPPB')] })
  })

  it('남은 기록으로 만든 순서가 달라도 그림이 같으면 다시 넣지 않는다', () => {
    const { show, reconciler } = watch()
    const whole = ledgerOf('PTPPPB')
    reconciler.agree(whole)
    // 첫 판과 끝 판을 지우면 화면은 타이가 먼저 나온 TPPPPB로도 보인다.
    expect(show(see('PTPPPB'), whole.slice(1, 5))).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })

  it('확인을 끝낸 뒤에도 기억한다', () => {
    const { show, reconciler } = watch()
    reconciler.agree(ledger)
    reconciler.reset()
    expect(show(see('BPB'), ledger.slice(0, 2)).type).toBe('hold')
  })

  it('화면에 한 장이라도 나온 판이면 세 장이 이어지기 전에 지워도 같다', () => {
    const { show, reconciler } = watch()
    const typed = [...ledgerOf('BP'), ...ledgerOf('BPB', 'manual').slice(2)]
    expect(show(see('BP'), typed, 3).type).toBe('wait')
    expect(reconciler.next(see('BPB'), typed, 10_000).type).toBe('wait')
    expect(show(see('BPB'), typed.slice(0, 2)).type).toBe('hold')
  })

  it('지운 뒤에 화면이 다른 결과를 보여 주면 이어서 기록한다', () => {
    const { show, reconciler } = watch()
    reconciler.agree(ledger)
    expect(added(show(see('BPP'), ledger.slice(0, 2)))).toBe('P')
  })

  it('화면에서도 사라지면 더 묻지 않는다', () => {
    const { show, reconciler } = watch()
    reconciler.agree(ledger)
    expect(show(see('BP'), ledger.slice(0, 2)).type).toBe('keep')
    expect(added(show(see('BPB'), ledger.slice(0, 2)))).toBe('B')
  })
})

describe('화면보다 먼저 입력한 판', () => {
  it.each(['B', 'BP'])('빈 화면에서 첫 판을 먼저 입력해도(%s) 새 슈로 닫지 않는다', (code) => {
    const { show } = watch()
    expect(show(see(''), [], 20).type).toBe('keep')
    expect(show(see(''), ledgerOf(code, 'manual'), 60)).toEqual({ type: 'wait', isLate: true })
    expect(show(see(code), ledgerOf(code, 'manual')).type).toBe('keep')
    // 화면에 나온 뒤에 비면 새 슈다.
    expect(show(see(''), ledgerOf(code, 'manual'), 7).type).toBe('new-shoe')
  })

  it('빈 화면에서 세 판 넘게 앞서면 새 슈로 닫지 않고 묻는다', () => {
    const { show } = watch()
    show(see(''), [], 20)
    expect(show(see(''), ledgerOf('BPB', 'manual'), 5).type).toBe('wait')
    expect(show(see(''), ledgerOf('BPB', 'manual'), 3)).toMatchObject({ type: 'hold', reason: 'mismatch', candidates: [[]] })
  })

  it('화면에 나왔던 판이 화면에서 사라지면 직접 입력한 판이어도 묻는다', () => {
    const { show, reconciler } = watch()
    const typed = [...ledgerOf('BP'), ...ledgerOf('BPP', 'manual').slice(2)]
    reconciler.agree(typed)
    expect(show(see('BP'), typed, 5).type).toBe('wait')
    expect(show(see('BP'), typed, 3)).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })
})

describe('사용자가 슈를 바꾸면', () => {
  const old = ledgerOf('BPPBPB')
  const other = (code: string, source: RoundSource = 'auto') => ledgerOf(code, source).map((round) => ({ ...round, id: `n${round.id}` }))

  /** 앞 슈가 화면에 보이는 채로 새 슈를 시작한 상태 */
  function leaveOld(code = 'BPPBPB') {
    const kit = watch()
    kit.reconciler.agree(ledgerOf(code))
    kit.show(see(code), ledgerOf(code))
    kit.reconciler.leave()
    return kit
  }

  it('화면에 앞 슈가 남아 있는 동안은 기다리고, 비면 첫 판부터 기록한다', () => {
    const { show } = leaveOld()
    expect(show(see('BPPBPB'), [], 60)).toEqual({ type: 'wait', isLate: true })
    expect(show(see('BPPBPB'), other('P', 'manual'), 10)).toEqual({ type: 'wait', isLate: true })
    expect(show(see(''), []).type).toBe('keep')
    expect(added(show(see('B'), []))).toBe('B')
  })

  it.each(['B', 'BP', 'BPB'])('앞 슈가 %s일 때도 그 판을 새 슈에 넣지 않는다', (code) => {
    const { show } = leaveOld(code)
    expect(show(see(code), [], 60).type).toBe('wait')
  })

  it('앞 슈가 흐려지며 사라지는 동안에도 묻지 않는다', () => {
    const { show } = leaveOld()
    expect(show({ ...see('BPPBPB'), minConfidence: 0.4 }, [], 20).type).toBe('wait')
  })

  it('빈 화면을 놓치고 새 슈의 첫 판을 봐도 이어서 기록한다', () => {
    const { show } = leaveOld()
    expect(added(show(see('BP'), []))).toBe('BP')
  })

  it('앞 슈가 화면에서 이어지면 새 슈에 넣지 않고 묻는다', () => {
    const { show } = leaveOld('BP')
    expect(show(see('BPB'), [], 7)).toMatchObject({ type: 'hold', reason: 'mismatch', candidates: [winnersOf('BPB')] })
  })

  it('다시 연 슈는 화면이 비어 있어도 닫지 않다가, 새 판이 나오면 묻는다', () => {
    const { show, reconciler } = watch()
    show(see(''), [], 10)
    reconciler.leave()
    expect(show(see(''), old, 60)).toEqual({ type: 'wait', isLate: true })
    expect(show(see('P'), old, 8)).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })

  it('다시 연 슈가 화면과 이어지면 그 뒤로는 평소와 같다', () => {
    const { show, reconciler } = watch()
    show(see(''), [], 10)
    reconciler.leave()
    show(see(''), old, 10)
    expect(show(see('BPPBPB'), old).type).toBe('keep')
    expect(show(see(''), old, 7).type).toBe('new-shoe')
  })
})

describe('기록이 화면을 따라가지 못한 동안', () => {
  const hideTie = (code: string, col: number) => {
    const screen = see(code)
    return { ...screen, cells: screen.cells.map((cell) => (cell.col === col ? { ...cell, tieMark: false } : cell)) }
  }

  it('지나온 집계와 순서가 다른 후보는 기록하지 않는다', () => {
    const { show } = watch()
    const ledger = ledgerOf('BPPB')
    // 네 번째 판의 타이 표시를 읽지 못한다. 집계로는 다음 판이 타이인 것을 안다.
    expect(show(hideTie('BPPBT', 2), ledger, 4).type).toBe('wait')
    // 그림만 보면 플레이어, 타이, 타이의 순서로 보인다.
    expect(show(hideTie('BPPBTPT', 2), ledger, 3)).toMatchObject({ type: 'hold', reason: 'mismatch' })
  })

  it.each(['PPBBPBBP', 'PPBBPBBPP'])('다른 테이블(%s)이 보였다가 돌아오면 그 테이블의 집계와는 견주지 않는다', (other) => {
    const { show } = watch()
    const ledger = ledgerOf('BPPBPB')
    expect(show(see(other), ledger, 8)).toMatchObject({ type: 'hold', reason: 'mismatch' })
    expect(added(show(see('BPPBPBBBT'), ledger, 2.5))).toBe('BBT')
  })

  // 확인용 영상에서 값이 흔들린 구간은 길어도 4초였다.
  it('마지막 칸이 10초 넘게 깜빡여 세 장이 이어지지 않으면 확인을 요청한다', () => {
    const { reconciler } = watch()
    const ledger = ledgerOf('BP')
    const whole = see('BPB')
    const blinked = { ...whole, cells: whole.cells.slice(0, 2) }
    const actions = Array.from({ length: 24 }, (_, index) => reconciler.next(index % 2 ? blinked : whole, ledger, index * FRAME_MS))
    expect(actions.findIndex((action) => action.type !== 'wait')).toBe(20)
    // 순서가 보이지 않는 장면에서도 같은 내용으로 묻는다.
    for (const action of actions.slice(20)) expect(action).toMatchObject({ type: 'hold', reason: 'mismatch', candidates: [winnersOf('BPB')], diff: [{ index: 2 }] })
  })

  it('깜빡이며 가려지면 보인 시간만 10초를 모아 묻는다', () => {
    const { reconciler } = watch()
    const hidden = { ...see('BPB'), counts: null }
    const actions = Array.from({ length: 44 }, (_, index) => reconciler.next(index % 2 ? hidden : see('BPB'), ledgerOf('BP'), index * FRAME_MS))
    expect(actions.findIndex((action) => action.type !== 'wait')).toBe(40)
    expect(actions[40]).toMatchObject({ type: 'hold', reason: 'mismatch', candidates: [winnersOf('BPB')] })
  })

  it('새 판이 한 장 보이고 오래 가려졌다가 다시 보이면 묻지 않고 세 장을 읽어 기록한다', () => {
    const { reconciler } = watch()
    // 가린 창이 움직여 장면마다 다르게 읽힌다.
    const hidden = ['BPB', 'BP'].map((code) => ({ ...see(code), counts: null }))
    const frames = [see('BPB'), ...Array.from({ length: 80 }, (_, index) => hidden[index % 2]!), see('BPB'), see('BPB'), see('BPB')]
    const actions = frames.map((screen, index) => reconciler.next(screen, ledgerOf('BP'), index * FRAME_MS))
    expect(actions.slice(0, -1).map((action) => action.type)).toEqual(Array.from({ length: 83 }, () => 'wait'))
    expect(added(actions.at(-1)!)).toBe('B')
  })

  it('어느 장면에서도 순서를 정하지 못하면 또렷하게 읽지 못한다고 알린다', () => {
    const { reconciler } = watch()
    const whole = see('BPBBP')
    const broken = [0, 1].map((drop) => ({ ...whole, cells: whole.cells.filter((_, index) => index !== drop) }))
    const actions = Array.from({ length: 30 }, (_, index) => reconciler.next(broken[index % 2]!, ledgerOf('BPBB'), index * FRAME_MS))
    expect(actions.findIndex((action) => action.type !== 'wait')).toBe(20)
    expect(actions.slice(20)).toEqual(Array.from({ length: 10 }, () => ({ type: 'hold', reason: 'low-confidence', candidates: [], diff: [] })))
  })

  it('한참 깜빡이다가 새 판이 또렷하게 나오면 묻지 않고 기록한다', () => {
    const { reconciler, show } = watch()
    const whole = see('BPB')
    const blinked = { ...whole, cells: whole.cells.slice(0, 2) }
    for (let index = 0; index < 40; index += 1) reconciler.next(index % 2 ? blinked : whole, ledgerOf('BPB'), index * FRAME_MS)
    expect(added(show(see('BPBB'), ledgerOf('BPB')))).toBe('B')
  })

  it('깜빡여도 빠진 판이 없으면 묻지 않는다', () => {
    const { reconciler } = watch()
    const whole = see('BPB')
    const blinked = { ...whole, cells: whole.cells.slice(0, 2) }
    const types = Array.from({ length: 40 }, (_, index) => reconciler.next(index % 2 ? blinked : whole, ledgerOf('BPB'), index * FRAME_MS).type)
    expect(new Set(types)).toEqual(new Set(['wait']))
  })
})

it('신뢰도가 낮은 채로 판 수가 달라진 화면이 이어지면 이유를 구분해 확인을 요청한다', () => {
  const { show } = watch()
  const dim = { ...see('BPB'), minConfidence: 0.5 }
  expect(show(dim, ledgerOf('BP'), 4).type).toBe('wait')
  expect(show(dim, ledgerOf('BP'), 5)).toMatchObject({ type: 'hold', reason: 'low-confidence' })
})

it('신뢰도가 낮아도 빠진 판이 없으면 묻지 않는다', () => {
  for (const code of ['BP', 'BPB', 'BPBB']) expect(watch().show({ ...see('BPB'), minConfidence: 0.5 }, ledgerOf(code), code === 'BP' ? 4 : 60).type, code).toBe('wait')
})

it('밀린 대로에서도 이어서 기록한다', () => {
  const narrow = { ...wide, columns: 10, derivedColumns: 10 }
  const code = 'BP'.repeat(12)
  expect(added(watch(narrow).show(see(`${code}BB`, narrow), ledgerOf(code)))).toBe('BB')
})

describe('무작위 누락 시험', () => {
  /** 가장 긴 시험이 CPU 8초를 쓰고 거의 모두 구현의 계산이다. 코어마다 일이 17개씩 밀린 기계에서는 136초가 걸린다. */
  const TIMEOUT = 180_000

  /** 화면을 1~most판씩 건너뛰며 보여 주고 기록을 정답과 비교한다. */
  function play(seed: number, shoes: number, errorRate: number, most = 3) {
    const random = seeded(seed)
    const result = { rounds: 0, wrong: 0, missed: 0, holds: 0, unfair: 0, sample: '' }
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
            // 적는 순간에 따진다. 뒤에 확인 요청에서 바로잡혀도 틀리게 적은 것은 틀린 것이다.
            const wrong = action.rounds.filter((round, index) => round.winner !== answer[ledger.length + index]).length
            if (wrong > 0) result.sample ||= `시드 ${seed}, ${shoe}번째 슈 ${position}판째: ${toCode(answer)}`
            result.wrong += wrong
            ledger = [...ledger, ...action.rounds.map((round, index): Round => ({ ...round, id: `r${ledger.length + index}`, source: 'auto', recordedAt: at }))]
          }
          held = action.type === 'hold'
          // 정답이 후보에 없거나, 그림이 구분되는데 물으면 잘못이다.
          if (action.type === 'hold' && !(action.reason === 'ambiguous' && action.candidates.some((one) => one.join() === answer.slice(0, position).join()))) result.unfair += 1
        }
        if (held) result.holds += 1
        // 화면에 나온 판을 적지도 묻지도 않았다.
        else if (ledger.length < position) result.missed += 1
        if (held || ledger.length < position) {
          // 사용자가 화면을 보고 바로잡았다고 본다.
          ledger = answer.slice(0, position).map((winner, index) => ({ id: `r${index}`, winner, playerPair: false, bankerPair: false, source: 'confirmed', recordedAt: at }))
          reconciler.agree(ledger)
          reconciler.reset()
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
    expect(result.missed).toBe(0)
  }, TIMEOUT)

  it('1~3판을 놓쳐도 잘못 기록하지 않고, 그림이 같을 때만 묻는다', () => {
    const result = play(31, 100, 0)
    expect(result.wrong, result.sample).toBe(0)
    expect(result.unfair).toBe(0)
    expect(result.missed).toBe(0)
    // 첫 결과와 타이를 함께 놓치면 BT와 TB의 그림이 같다.
    expect(result.holds / result.rounds).toBeLessThan(0.005)
  }, TIMEOUT)

  it('칸을 0.2%씩 틀려도 잘못 기록한 판이 없다', () => {
    const result = play(32, 60, 0.002)
    expect(result.wrong, result.sample).toBe(0)
    expect(result.missed / result.rounds).toBeLessThan(0.001)
    expect(result.holds / result.rounds).toBeLessThan(0.01)
  }, TIMEOUT)
})
