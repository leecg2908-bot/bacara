import { buildBigRoad } from '@scoreboard/core'
import type { MainWinner, Winner } from '@scoreboard/core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeBigRoad } from './decodeBigRoad.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const COLUMNS = 41
const winnersOf = (code: string) => [...code].map((letter): Winner => (letter === 'B' ? 'banker' : letter === 'P' ? 'player' : 'tie'))
const repeat = (...runs: Array<[string, number]>) => runs.map(([letter, count]) => letter.repeat(count)).join('')
/** 타이를 뺀 판 순서를 대로로 그려 칸만 남긴다. */
const draw = (winners: readonly Winner[]) =>
  buildBigRoad(winners.map((winner, index) => ({ id: String(index), winner, playerPair: false, bankerPair: false }))).map(({ col, row, value }) => ({
    col, row, winner: value as MainWinner,
  }))
const decode = (winners: readonly Winner[], columns = COLUMNS) => decodeBigRoad(draw(winners), { columns, mainCount: winners.filter((w) => w !== 'tie').length })
const codes = (result: ReturnType<typeof decodeBigRoad>) => (result.ok ? result.sequences.map(toCode) : result.reason)

describe('대로에서 판 순서 복원', () => {
  it('빈 대로는 0판이다', () => expect(codes(decode([]))).toEqual(['']))

  it.each(['B', 'BPB', 'BBBPPB', repeat(['B', 9]), repeat(['P', 7], ['B', 3], ['P', 2])])('%s를 되돌린다', (code) => {
    expect(codes(decode(winnersOf(code)))).toContain(code)
  })

  it('B×8 P×1 B×5와 B×7 P×1 B×6은 그림이 같아 둘 다 돌려준다', () => {
    const first = repeat(['B', 8], ['P', 1], ['B', 5])
    const second = repeat(['B', 7], ['P', 1], ['B', 6])
    expect(codes(decode(winnersOf(first)))).toEqual(codes(decode(winnersOf(second))))
    expect([...codes(decode(winnersOf(first)))].sort()).toEqual([first, second].sort())
  })

  it('긴 줄이 여러 번 나온 슈도 되돌린다', () => {
    const seed = 777
    const random = seeded(seed)
    for (let shoe = 0; shoe < 3000; shoe += 1) {
      const stay = 0.7 + random() * 0.25
      let last: Winner = 'banker'
      const winners = Array.from({ length: 20 + Math.floor(random() * 56) }, () => (last = random() < stay ? last : last === 'banker' ? 'player' : 'banker'))
      const result = decode(winners)
      const found = result.ok ? result.sequences.some((sequence) => sequence.join() === winners.join()) : result.reason === 'scrolled'
      if (!found) expect.fail(`시드 ${seed}, ${shoe}번째 슈: ${toCode(winners)}`)
    }
  })

  it('무작위 6,000슈의 원래 순서가 항상 후보에 있다', () => {
    const seed = 20261223
    const random = seeded(seed)
    let several = 0
    for (let shoe = 0; shoe < 6000; shoe += 1) {
      const winners = randomShoe(random, 0)
      // 밀리지 않은 화면을 되돌리는 시험이므로 열 수는 넉넉히 둔다.
      const result = decode(winners, 100)
      const found = result.ok && result.sequences.some((sequence) => sequence.join() === winners.join())
      if (!found) expect.fail(`시드 ${seed}, ${shoe}번째 슈: ${toCode(winners)}`)
      if (result.ok && result.sequences.length > 1) several += 1
    }
    // 드물지만 실제로 있는 경우라 검산이 필요하다 (TRD 6.3: 약 1.9%).
    expect(several).toBeGreaterThan(60)
    expect(several).toBeLessThan(240)
  })
})

describe('되돌릴 수 없는 화면', () => {
  const long = winnersOf('BP'.repeat(25))
  const scrolled = (hidden: number) =>
    draw(long).flatMap((cell) => (cell.col >= hidden ? [{ ...cell, col: cell.col - hidden }] : []))

  it('왼쪽 열이 밀려나면 실패로 돌려준다', () => {
    expect(decodeBigRoad(scrolled(9), { columns: COLUMNS, mainCount: 50 })).toEqual({ ok: false, reason: 'scrolled' })
  })

  it('집계가 없고 마지막 열까지 찼으면 밀렸는지 알 수 없으므로 실패로 본다', () => {
    expect(decodeBigRoad(scrolled(9), { columns: COLUMNS, mainCount: null })).toEqual({ ok: false, reason: 'scrolled' })
    expect(decodeBigRoad(draw(long.slice(0, 20)), { columns: COLUMNS, mainCount: null }).ok).toBe(true)
  })

  it('판 수가 칸 수와 다르면 잘못 읽은 것이다', () => {
    expect(decodeBigRoad(draw(winnersOf('BBP')), { columns: COLUMNS, mainCount: 4 })).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('규칙으로 만들 수 없는 그림이면 실패로 돌려준다', () => {
    const floating = [...draw(winnersOf('BBP')), { col: 5, row: 3, winner: 'player' as const }]
    expect(decodeBigRoad(floating, { columns: COLUMNS, mainCount: 4 })).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('같은 색 칸이 가득 찬 잘못된 영역에서도 멈추지 않고 바로 거절한다', () => {
    const dense = Array.from({ length: 30 * 6 }, (_, index) => ({
      col: Math.floor(index / 6),
      row: index % 6,
      winner: (Math.floor(index / 6) % 2 === 0 || index % 6 === 5 ? 'banker' : 'player') as MainWinner,
    }))
    expect(decodeBigRoad(dense, { columns: COLUMNS, mainCount: dense.length })).toEqual({ ok: false, reason: 'unreadable' })
  })
})

it('샘플 영상의 정답을 그린 대로는 정답으로 되돌아온다', () => {
  const path = join(import.meta.dirname, '../../../fixtures/evolution-speed-mobile/shoe-01.json')
  const { rounds } = JSON.parse(readFileSync(path, 'utf8')) as { rounds: Array<{ winner: Winner }> }
  const main = rounds.map((round) => round.winner).filter((winner) => winner !== 'tie')
  expect(codes(decode(main))).toEqual([toCode(main)])
})
