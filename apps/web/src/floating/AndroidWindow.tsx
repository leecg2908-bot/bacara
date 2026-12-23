import { useState } from 'react'
import { useCapture, useServices } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { FloatingWindow } from './FloatingWindow.tsx'
import { useFloating } from './FloatingContext.ts'
import { FloatSetup } from './FloatSetup.tsx'
import { MoveButton } from './MoveButton.tsx'
import { OverlapWarning } from './OverlapWarning.tsx'
import './floatingWindow.css'
import './androidWindow.css'

/** 안드로이드의 떠 있는 창. 어디를 끌어도 창이 움직이므로 스크롤 없이 모두 보여야 한다. */
export function AndroidWindow() {
  const { state, isCovered } = useCapture()
  const isSettingUp = state === 'calibrating' || state === 'syncing'
  return (
    <div className="android-window">
      <FloatHeader />
      <div className="android-body">
        <FloatingWindow panel={isSettingUp ? <FloatSetup /> : state === 'tracking' && isCovered ? <OverlapWarning /> : undefined} />
      </div>
    </div>
  )
}

function FloatHeader() {
  const { t } = useI18n()
  const { capture } = useServices()
  const { state } = useCapture()
  const { close } = useFloating()
  const isReading = state !== 'idle' && state !== 'lost'
  const [isAsking, setAsking] = useState(false)
  if (isAsking && !isReading) setAsking(false)

  if (isAsking) {
    return (
      <header className="float-header">
        <p role="alert">{t.floating.confirmClose}</p>
        <button
          type="button"
          className="float-tool"
          onClick={() => {
            // 스스로 끈 것이므로 끊긴 것으로 남기지 않는다.
            capture.stop()
            close()
          }}
        >
          {t.common.close}
        </button>
        {/* [닫기]가 있던 자리에 두어 두 번 눌러도 닫히지 않게 한다. */}
        <button type="button" className="float-tool" onClick={() => setAsking(false)}>
          {t.common.cancel}
        </button>
      </header>
    )
  }
  return (
    <header className="float-header">
      <MoveButton className="float-tool float-move">
        <svg viewBox="0 0 10 16" aria-hidden="true">
          <path d="M2 3v.01M8 3v.01M2 8v.01M8 8v.01M2 13v.01M8 13v.01" />
        </svg>
      </MoveButton>
      <span className="muted">{t.floating.drag}</span>
      <button type="button" className="float-tool" onClick={() => (isReading ? setAsking(true) : close())}>
        {t.common.close}
      </button>
    </header>
  )
}
