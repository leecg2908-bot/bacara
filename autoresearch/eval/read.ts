// 고정 평가 3. 그려 만든 로드 판을 화면 공유처럼 색을 뭉개고 어둡게 하고 잡음을 넣은 뒤 정확히 읽는 비율.
import { buildBigRoad } from '@scoreboard/core'
import type { Winner } from '@scoreboard/core'
import { visibleCells } from '../../packages/vision/src/crossCheck.ts'
import { evolutionSpeedMobile as profile } from '../../packages/vision/src/profiles/evolutionSpeedMobile.ts'
import { readBoard } from '../../packages/vision/src/readBoard.ts'
import { MIN_CONFIDENCE } from '../../packages/vision/src/reconcile.ts'
import { drawPanel, placeInScreen, roundsOf, smearColor } from '../../packages/vision/src/testing/drawPanel.ts'
import { seeded, toCode } from '../../packages/vision/src/testing/random.ts'

const [seedText = '1', only] = process.argv.slice(2)
/** 판 수 구간마다 같은 수를 잰다. 세 자리 판 수는 드물지만 읽지 못하면 끝까지 기록할 수 없다. */
const GROUPS = { '1~29': [1, 29], '30~59': [30, 59], '60~85': [60, 85], '100~112': [100, 112] } as const
const EACH = 150
/** 구간마다 따로 실행해도 같은 결과가 나오게 난수를 나눈다. */
const names = Object.keys(GROUPS)
const random = seeded(Number(seedText) * 100 + names.indexOf(only ?? ''))
const between = (from: number, to: number) => from + random() * (to - from)
if (!only || !names.includes(only)) throw new Error(`구간을 정해 주세요: ${names.join(', ')}`)

const shoe = (length: number): Winner[] => {
  const stay = between(0.45, 0.6)
  let last: Winner = 'player'
  return Array.from({ length }, () => {
    if (random() < 0.0952) return 'tie'
    return (last = random() < stay ? last : last === 'banker' ? 'player' : 'banker')
  })
}

const wrongs: string[] = []
const groups: Record<string, { right: number; why: Record<string, number> }> = {}
for (const [name, [from, to]] of Object.entries(GROUPS).filter(([one]) => one === only)) {
  const group = (groups[name] = { right: 0, why: {} as Record<string, number> })
  for (let index = 0; index < EACH; index += 1) {
    const winners = shoe(Math.floor(between(from, to + 1)))
    const rounds = roundsOf(toCode(winners))
    const main = buildBigRoad(rounds)
    const { cells: truth, hidden } = visibleCells(main, profile.columns)
    const [scale, brightness, noise] = [between(0.65, 1.8), between(0.7, 1), between(0, 10)]
    const panel = drawPanel(rounds, profile, { scale, brightness, scrolled: hidden })
    const { frame, region } = placeInScreen(panel, { width: panel.width + 9, height: panel.height + 9 }, { x: Math.floor(between(0, 9)), y: Math.floor(between(0, 9)) })
    const image = smearColor(frame)
    for (let at = 0; at < image.data.length; at += 4) {
      const shift = between(-noise, noise)
      for (let channel = 0; channel < 3; channel += 1) image.data[at + channel] = (image.data[at + channel] ?? 0) + shift
    }
    const board = readBoard(image, region, profile)
    const count = (winner: Winner) => winners.filter((one) => one === winner).length
    const expected = { total: winners.length, banker: count('banker'), player: count('player'), tie: count('tie') }
    const { counts } = board
    const isCounted = counts !== null && (['total', 'banker', 'player', 'tie'] as const).every((key) => counts[key] === expected[key])
    const keyOf = (cell: { col: number; row: number }, winner: string, tie: boolean) => `${cell.col}:${cell.row}:${winner}:${tie}`
    const seen = board.cells.map((cell) => keyOf(cell, cell.winner, cell.tieMark)).sort().join()
    const isDrawn = seen === truth.map((cell) => keyOf(cell, cell.value, cell.tieCount > 0)).sort().join()
    // 첫 결과 전에 타이만 나온 화면은 고리가 없다.
    const isRight = isCounted && (isDrawn || main.every((cell) => cell.value === 'tie'))
    const isSure = board.minConfidence >= MIN_CONFIDENCE && counts !== null
    if (isRight && isSure) group.right += 1
    else {
      const why = counts === null ? '집계' : isRight ? '확신 못 함' : isSure ? '틀림' : '칸'
      group.why[why] = (group.why[why] ?? 0) + 1
      if (isSure && !isRight) wrongs.push(`${scale.toFixed(2)}배 밝기 ${brightness.toFixed(2)}: ${toCode(winners)}`)
    }
  }
}
const right = Object.values(groups).reduce((sum, group) => sum + group.right, 0)
console.log(JSON.stringify({ score: right / EACH, wrong: wrongs.length, groups, wrongs: wrongs.slice(0, 5) }))
