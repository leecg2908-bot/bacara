import type { AskRoad } from '@scoreboard/core'

/** 판이 적어 問路를 하나도 계산할 수 없는지 */
export const isAskEmpty = ({ banker, player }: AskRoad): boolean => [...Object.values(banker), ...Object.values(player)].every((color) => color === null)
