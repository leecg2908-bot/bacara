import type { KeyboardEvent } from 'react'

/** 브라우저는 누르고 있는 Enter가 되풀이될 때마다 버튼을 누른다. 한 번 누르면 한 판만 넣고 한 판만 되돌린다. */
export function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.repeat && event.key === 'Enter') event.preventDefault()
}
