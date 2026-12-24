import type { Readable } from '../state/types.ts'
import { createValue } from '../state/value.ts'

const isOpen = createValue(false)
let count = 0

/** 대화상자가 열려 있는지. 그동안에는 대화상자 밖의 것을 누를 수 없다. */
export const isDialogOpen: Readable<boolean> = isOpen

/** 대화상자를 연 뒤에 부르고, 닫을 때 돌려받은 함수를 부른다. */
export function countDialog(): () => void {
  isOpen.set(++count > 0)
  return () => isOpen.set(--count > 0)
}
