// TRD 6.3의 모의시험. 화면의 색 판별은 다루지 않고 대조 규칙만 시험한다.
// 실행: node scripts/p0/simulate-matching.ts [설정마다 돌릴 슈 수] [시드]
import type { MainWinner, Winner } from '@scoreboard/core'
import { decodeBig, matchingExtensions, sameAsk, sameDerived } from './match.ts'
import { DERIVED, LOOKBACK, ROWS, askColors, cellKey, derivedSequence, drawBoard, layout } from './roads.ts'

const shoes = Number(process.argv[2] ?? 60)
let seed = Number(process.argv[3] ?? 20261223)
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
}
const draw = (): Winner => {
  const value = random()
  return value < 0.4586 ? 'banker' : value < 0.9048 ? 'player' : 'tie'
}
const shoeOf = <T>(next: () => T) => Array.from({ length: 60 + Math.floor(random() * 26) }, next)
const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(2)}%`

/** 화면에 보이는 칸과 집계를 만들고, 오류율만큼 칸을 바꾼다. 화면은 밀리지 않는다고 본다. */
function look(rounds: readonly Winner[], errorRate: number) {
  const board = drawBoard(rounds)
  const big = new Map([...board.cells].map(([key, cell]) => [key, { winner: cell.winner, tie: cell.ties > 0 }]))
  if (errorRate > 0) {
    for (let index = 0; index < 41 * ROWS; index += 1) {
      if (random() >= errorRate) continue
      const key = cellKey(Math.floor(index / ROWS), index % ROWS)
      const cell = big.get(key)
      if (!cell) big.set(key, { winner: random() < 0.5 ? 'banker' : 'player', tie: false })
      else if (random() < 1 / 3) big.delete(key)
      else if (random() < 0.5) big.set(key, { winner: cell.winner === 'banker' ? 'player' : 'banker', tie: cell.tie })
      else big.set(key, { ...cell, tie: !cell.tie })
    }
  }
  return { big, counts: board.counts, derived: derivedCells(board.runs) }
}

function derivedCells(runs: readonly number[]) {
  const cells = (name: (typeof DERIVED)[number]) =>
    new Map(layout(derivedSequence(runs, LOOKBACK[name])).map((cell) => [cellKey(cell.col, cell.row), cell.value]))
  return { eye: cells('eye'), small: cells('small'), cockroach: cells('cockroach') }
}

console.log(`[이어서 기록] 설정마다 ${shoes}슈, 한 번에 1~3판 진행`)
for (const errorRate of [0, 0.002]) {
  for (const counts of [false, true]) {
    let rounds = 0
    let wrong = 0
    let steps = 0
    let unresolved = 0
    for (let shoe = 0; shoe < shoes; shoe += 1) {
      const answer = shoeOf(draw)
      for (let position = 0; position < answer.length; ) {
        const next = Math.min(answer.length, position + 1 + Math.floor(random() * 3))
        const found = matchingExtensions(answer.slice(0, position), look(answer.slice(0, next), errorRate), { counts, derived: false })
        steps += 1
        rounds += next - position
        if (found.length !== 1) unresolved += 1
        else if (found[0]?.join() !== answer.slice(position, next).join()) wrong += 1
        position = next
      }
    }
    const checks = counts ? '대로 + 집계' : '대로만     '
    console.log(`  칸 오류율 ${errorRate * 100}%, ${checks}: ${rounds}판, 잘못 기록 ${wrong}번, 한 번에 정해지지 않음 ${percent(unresolved, steps)}`)
  }
}

const connections = shoes * 25
let bent = 0
let ambiguous = 0
let afterAsk = 0
let afterDerived = 0
for (let shoe = 0; shoe < connections; shoe += 1) {
  const answer = shoeOf((): MainWinner => (random() < 0.507 ? 'banker' : 'player'))
  const board = drawBoard(answer)
  if (board.runs.some((length) => length > ROWS)) bent += 1
  const candidates = decodeBig(board.cells).map(drawBoard)
  if (candidates.length < 2) continue
  ambiguous += 1
  const ask = { banker: askColors(board, 'banker'), player: askColors(board, 'player') }
  if (candidates.filter((candidate) => sameAsk(candidate, ask)).length > 1) afterAsk += 1
  const derived = derivedCells(board.runs)
  if (candidates.filter((candidate) => sameDerived(candidate, derived, Infinity)).length > 1) afterDerived += 1
}
console.log(`[처음 연결] ${connections}슈, 타이 제외, 칸 오류 없음`)
console.log(`  7판 이상 이어진 줄이 있음 ${percent(bent, connections)}`)
console.log(`  대로에 맞는 순서가 둘 이상 ${percent(ambiguous, connections)}`)
console.log(`  問路를 더해도 정해지지 않음 ${percent(afterAsk, connections)}`)
console.log(`  중국점 3개를 더해도 정해지지 않음 ${afterDerived}건`)
