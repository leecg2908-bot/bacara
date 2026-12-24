import { useId, useLayoutEffect, useRef, useState } from 'react'
import { MAX_ROUNDS } from '@scoreboard/core'
import type { Winner } from '@scoreboard/core'
import { useDevice, useRecorder, useServices, useSettings } from '../../app/ServicesContext.ts'
import { ignoreHeldEnter } from '../../components/heldEnter.ts'
import { ResultButtons } from '../../components/ResultButtons.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { useShortcuts } from './useShortcuts.ts'
import type { ShortcutKey } from './useShortcuts.ts'

const NO_PAIRS = { bankerPair: false, playerPair: false }
const WINNER_OF: Record<Exclude<ShortcutKey, 'z'>, Winner> = { b: 'banker', p: 'player', t: 'tie' }

export function InputPanel() {
  const { t, format } = useI18n()
  const { recorder } = useServices()
  const { shoe, status, canUndo } = useRecorder()
  const { isWriter, platform } = useDevice()
  const { haptics, leftHanded, shortcutsEnabled } = useSettings()
  const [pairs, setPairs] = useState(NO_PAIRS)
  const [message, setMessage] = useState({ text: '', isError: false })
  const titleId = useId()
  const panel = useReportedHeight()
  // 새 슈로 바뀌는 잠깐은 막지 않는다. 막으면 초점을 잃고, 그사이 누른 것은 recorder가 거른다.
  const disabled = !isWriter || (status === 'loading' && !shoe)

  const roundCount = () => recorder.getSnapshot().shoe?.rounds.length ?? 0

  const record = (winner: Winner) => {
    const error = recorder.record({ winner, ...pairs })
    if (error) {
      if (error.reason === 'round-limit-exceeded') setMessage({ text: format(t.board.limit, { limit: MAX_ROUNDS }), isError: true })
      return
    }
    if (haptics) navigator.vibrate?.(15)
    setPairs(NO_PAIRS)
    setMessage({ text: format(t.board.recorded, { number: roundCount(), winner: t.common.winner[winner] }), isError: false })
  }
  const undo = () => {
    if (recorder.dispatch({ type: 'undo' })) return
    setMessage({ text: format(t.board.undone, { count: roundCount() }), isError: false })
  }
  useShortcuts(shortcutsEnabled && !disabled, (key) => (key === 'z' ? undo() : record(WINNER_OF[key])))

  const undoButton = (
    <button type="button" className="button" disabled={disabled || !canUndo} onClick={undo}>
      {t.common.undo}
    </button>
  )
  return (
    <section ref={panel} className="input-panel panel" role="group" aria-labelledby={titleId} onKeyDown={ignoreHeldEnter}>
      <h2 id={titleId} className="visually-hidden">
        {t.board.input.title}
      </h2>
      <div className="input-options">
        {leftHanded && undoButton}
        {(['bankerPair', 'playerPair'] as const).map((pair) => (
          <button
            key={pair}
            type="button"
            className="button pair-toggle"
            aria-pressed={pairs[pair]}
            disabled={disabled}
            onClick={() => setPairs({ ...pairs, [pair]: !pairs[pair] })}
          >
            <span>
              <svg viewBox="0 0 1 1" aria-hidden="true">
                <circle className={pair === 'bankerPair' ? 'fill-banker' : 'fill-player'} cx="0.5" cy="0.5" r="0.5" />
                <path className="pair-check" d="M0.26 0.52L0.44 0.7L0.75 0.34" />
              </svg>
              {pair === 'bankerPair' ? t.common.pair.banker : t.common.pair.player}
            </span>
          </button>
        ))}
        {!leftHanded && undoButton}
      </div>
      <ResultButtons disabled={disabled} onRecord={record} />
      {/* 같은 문구가 이어져도 읽어 주도록 판 번호를 함께 넣는다. */}
      <p className={message.isError ? 'input-error' : 'visually-hidden'} aria-live="polite">
        {message.text}
      </p>
      {shortcutsEnabled && platform === 'desktop-web' && <p className="input-hint muted">{t.board.input.shortcuts}</p>}
    </section>
  )
}

/** 휴대폰과 태블릿에서는 패널을 화면 아래에 고정한다. 본문과 알림이 비켜 주도록 실제 높이를 --input-panel에 적는다. */
function useReportedHeight() {
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = panel.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const { style } = document.documentElement
    const observer = new ResizeObserver(() => style.setProperty('--input-panel', `${Math.ceil(element.getBoundingClientRect().height)}px`))
    observer.observe(element)
    return () => {
      observer.disconnect()
      style.removeProperty('--input-panel')
    }
  }, [])
  return panel
}
