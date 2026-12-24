import { useEffect, useEffectEvent } from 'react'
import type { Winner } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'

type ShortcutKey = 'b' | 'p' | 't' | 'z'

const CODES: Record<string, ShortcutKey> = { KeyB: 'b', KeyP: 'p', KeyT: 't', KeyZ: 'z' }
const WINNER_OF: Record<Exclude<ShortcutKey, 'z'>, Winner> = { b: 'banker', p: 'player', t: 'tie' }
const EDITABLE = 'input:not([type="radio"], [type="checkbox"], [type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"])'

/** 영문 자판은 글자로, 한글처럼 글자가 다른 자판은 키의 자리로 찾는다. */
function shortcutOf({ key, code }: KeyboardEvent): ShortcutKey | undefined {
  const letter = key.toLowerCase()
  return /^[a-z]$/.test(letter) ? Object.values(CODES).find((item) => item === letter) : CODES[code]
}

/** B, P, T로 기록하고 Z로 되돌린다. view는 키를 들을 창이고, 없으면 듣지 않는다. */
export function useShortcuts(view: Window | undefined, onRecord: (winner: Winner) => void, onUndo: () => void) {
  const { shortcutsEnabled } = useSettings()
  const press = useEffectEvent((key: ShortcutKey) => (key === 'z' ? onUndo() : onRecord(WINNER_OF[key])))
  useEffect(() => {
    if (!view || !shortcutsEnabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      // 다른 창의 요소는 이 창의 Element가 아니어서 instanceof로 확인할 수 없다.
      if ((event.target as Partial<Element> | null)?.closest?.(EDITABLE)) return
      if (view.document.querySelector('dialog[open]')) return
      const key = shortcutOf(event)
      if (!key) return
      event.preventDefault()
      press(key)
    }
    view.addEventListener('keydown', onKeyDown)
    return () => view.removeEventListener('keydown', onKeyDown)
  }, [view, shortcutsEnabled])
}
