// 시험 전용. 그림을 거치지 않고, 오류 없이 읽은 화면을 바로 만든다.
import { buildAskRoad, buildRoads, buildShoeStats } from '@scoreboard/core'
import type { Winner } from '@scoreboard/core'
import { evolutionSpeedMobile } from '../profiles/evolutionSpeedMobile.ts'
import type { BoardSnapshot, ScreenProfile } from '../types.ts'

export const winnersOf = (code: string) => [...code].map((letter): Winner => (letter === 'B' ? 'banker' : letter === 'P' ? 'player' : 'tie'))
/** 열 수의 영향을 빼고 규칙만 보기 위해 넓은 화면으로 시험한다. */
export const wide: ScreenProfile = { ...evolutionSpeedMobile, columns: 100, derivedColumns: 100 }

/** 오류 없이 읽은 화면. 화면에 보이지 않는 열은 밀려난 것으로 뺀다. */
export function look(winners: readonly Winner[], profile = wide): BoardSnapshot {
  const rounds = winners.map((winner, index) => ({ id: String(index), winner, playerPair: false, bankerPair: false, source: 'auto' as const, recordedAt: 0 }))
  const roads = buildRoads(rounds)
  const stats = buildShoeStats(rounds)
  const visible = <T extends { col: number }>(cells: T[], columns: number) => {
    const hidden = Math.max(0, ...cells.map((cell) => cell.col + 1 - columns))
    return cells.filter((cell) => cell.col >= hidden).map((cell) => ({ ...cell, col: cell.col - hidden }))
  }
  const derived = (name: 'eye' | 'small' | 'cockroach') => visible(roads[name], profile.derivedColumns).map(({ col, row, value }) => ({ col, row, color: value }))
  return {
    cells: visible(roads.bigRoad, profile.columns).map((cell) => ({
      col: cell.col, row: cell.row, winner: cell.value, tieMark: cell.tieCount > 0, playerPair: false, bankerPair: false, confidence: 1,
    })),
    counts: { total: stats.roundCount, banker: stats.bankerCount, player: stats.playerCount, tie: stats.tieCount },
    derived: { eye: derived('eye'), small: derived('small'), cockroach: derived('cockroach') },
    askRoad: buildAskRoad(rounds),
    covered: [],
    minConfidence: 1,
  }
}
