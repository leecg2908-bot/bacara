import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { Winner } from '@scoreboard/core'
import { useDevice, useSettings } from '../../app/ServicesContext.ts'
import { ignoreHeldEnter } from '../../components/heldEnter.ts'
import { ResultButtons } from '../../components/ResultButtons.tsx'
import { useRoundInput } from '../../components/useRoundInput.ts'
import { useShortcuts } from '../../components/useShortcuts.ts'
import { useI18n } from '../../i18n/useI18n.ts'

const NO_PAIRS = { bankerPair: false, playerPair: false }

export function InputPanel() {
  const { t } = useI18n()
  const { platform } = useDevice()
  const { leftHanded, shortcutsEnabled } = useSettings()
  const { disabled, canUndo, undo, notice, ...input } = useRoundInput()
  const [pairs, setPairs] = useState(NO_PAIRS)
  const titleId = useId()
  const panel = useReportedHeight()

  const record = (winner: Winner) => {
    if (input.record({ winner, ...pairs })) setPairs(NO_PAIRS)
  }
  useShortcuts(disabled ? undefined : window, record, undo)

  // 마지막 판을 되돌리면 버튼이 꺼지는데, disabled는 그때 초점을 잃으므로 aria-disabled를 쓴다.
  const noUndo = disabled || !canUndo
  const undoButton = (
    <button type="button" className="button" aria-disabled={noUndo} onClick={() => !noUndo && undo()}>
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
      <p className={notice.isError ? 'input-error' : 'visually-hidden'} aria-live="polite">
        <span key={notice.key}>{notice.text}</span>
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
