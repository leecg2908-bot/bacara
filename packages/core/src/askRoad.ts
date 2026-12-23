import { buildDerivedRoad } from './roads.ts'
import type { Lookback } from './roads.ts'
import type { AskRoad, AskRoadOutcome, AskRoadPreview, DerivedRoadName, MainWinner, RoadInput } from './types.ts'

const LOOKBACK = { eye: 1, small: 2, cockroach: 3 } as const satisfies Record<DerivedRoadName, Lookback>

/** 다음 판이 이 결과라면 중국점에 새로 생길 칸. 생기지 않으면 null. */
function nextCell(records: readonly RoadInput[], winner: MainWinner, road: DerivedRoadName) {
  const lookback = LOOKBACK[road]
  const hypothetical: RoadInput = { id: 'ask-road', winner, playerPair: false, bankerPair: false }
  const after = buildDerivedRoad([...records, hypothetical], lookback)
  // 한 판은 중국점에 칸을 많아야 하나 더한다. 늘지 않았으면 마지막 칸은 이미 있던 칸이다.
  return after.length > buildDerivedRoad(records, lookback).length ? (after.at(-1) ?? null) : null
}

function ask(records: readonly RoadInput[], winner: MainWinner): { colors: AskRoadOutcome; cells: AskRoadPreview[MainWinner] } {
  const eye = nextCell(records, winner, 'eye')
  const small = nextCell(records, winner, 'small')
  const cockroach = nextCell(records, winner, 'cockroach')
  const position = (cell: typeof eye) => cell && { row: cell.row, col: cell.col }
  return {
    colors: { eye: eye?.value ?? null, small: small?.value ?? null, cockroach: cockroach?.value ?? null },
    cells: { eye: position(eye), small: position(small), cockroach: position(cockroach) },
  }
}

/** 問路. 다음 결과를 맞히는 기능이 아니라, 그 결과를 넣었을 때 그려질 모양을 미리 보여 준다. */
export function buildAskRoad(records: readonly RoadInput[]): AskRoad {
  const banker = ask(records, 'banker')
  const player = ask(records, 'player')
  return {
    banker: banker.colors,
    player: player.colors,
    previewCells: { banker: banker.cells, player: player.cells },
  }
}
