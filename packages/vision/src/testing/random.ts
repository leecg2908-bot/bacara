// 시험 전용. 시드를 고정한 난수와 무작위 슈.
import type { Winner } from '@scoreboard/core'

export function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

/** 60~85판. tieRate가 0이면 타이가 없다. */
export function randomShoe(random: () => number, tieRate = 0.0952): Winner[] {
  return Array.from({ length: 60 + Math.floor(random() * 26) }, () => {
    if (random() < tieRate) return 'tie'
    return random() < 0.507 ? 'banker' : 'player'
  })
}

export const toCode = (winners: readonly Winner[]) => winners.map((winner) => ({ banker: 'B', player: 'P', tie: 'T' })[winner]).join('')
