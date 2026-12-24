import { encodeRounds } from './shoeFormat.ts'
import type { Shoe } from './types.ts'

/** same: 기기에 이미 있는 판이다. new: 기기에 없는 슈다. copy: 같은 슈인데 판이 달라 사본으로 넣는다. */
export type ImportAction = 'same' | 'new' | 'copy'

export interface ImportItem {
  shoe: Shoe
  action: ImportAction
}

const keysOf = (shoe: Shoe) => encodeRounds(shoe.rounds).rounds.map((round) => JSON.stringify(round))

/**
 * 백업 파일의 슈마다 할 일을 정한다. 기기의 기록은 바꾸지 않는다.
 * stored는 숨기지 않은 슈만 준다. 지운 슈와 판도 이름도 없는 슈는 되살릴 것이 없어 뺀다.
 */
export function planImport(stored: readonly Shoe[], backup: readonly Shoe[]): ImportItem[] {
  const ids = new Set(stored.map((shoe) => shoe.id))
  // 첫 판이 같은 슈끼리만 견준다. 동기화가 사본으로 옮기면 슈의 ID는 바뀌지만 판은 그대로다.
  const byFirst = new Map<string, string[][]>()
  for (const shoe of stored) {
    const keys = keysOf(shoe)
    const [first] = keys
    if (first !== undefined) byFirst.set(first, [...(byFirst.get(first) ?? []), keys])
  }
  /** 백업한 뒤에 이어 적은 슈도 백업의 판을 모두 담고 있다. */
  const isStored = (keys: readonly string[]) =>
    (byFirst.get(keys[0] ?? '') ?? []).some((other) => keys.every((key, index) => key === other[index]))

  return backup
    .filter((shoe) => shoe.deletedAt === undefined && (shoe.rounds.length > 0 || shoe.title !== ''))
    .map((shoe) => {
      const hasId = ids.has(shoe.id)
      if (shoe.rounds.length === 0) return { shoe, action: hasId ? 'same' : 'new' }
      return { shoe, action: isStored(keysOf(shoe)) ? 'same' : hasId ? 'copy' : 'new' }
    })
}
