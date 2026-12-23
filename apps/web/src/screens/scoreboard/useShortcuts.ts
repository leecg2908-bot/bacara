import { useEffect, useEffectEvent } from 'react'

export type ShortcutKey = 'b' | 'p' | 't' | 'z'

const CODES: Record<string, ShortcutKey> = { KeyB: 'b', KeyP: 'p', KeyT: 't', KeyZ: 'z' }
const EDITABLE = 'input:not([type="radio"], [type="checkbox"], [type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"])'

/** 영문 자판은 글자로, 한글처럼 글자가 다른 자판은 키의 자리로 찾는다. */
function shortcutOf({ key, code }: KeyboardEvent): ShortcutKey | undefined {
  const letter = key.toLowerCase()
  return /^[a-z]$/.test(letter) ? Object.values(CODES).find((item) => item === letter) : CODES[code]
}

export function useShortcuts(enabled: boolean, onPress: (key: ShortcutKey) => void) {
  const press = useEffectEvent(onPress)
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return
      if (document.querySelector('dialog[open]')) return
      const key = shortcutOf(event)
      if (!key) return
      event.preventDefault()
      press(key)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
