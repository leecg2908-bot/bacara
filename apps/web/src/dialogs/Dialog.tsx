import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import './dialog.css'

interface DialogProps {
  title: string
  /** 주지 않으면 닫을 수 없는 대화상자다. */
  onClose?: () => void
  /** 앱과 함께 열리면 서서히 나타내지 않는다. 그만큼 첫 화면이 늦게 보인다. */
  isInstant?: boolean
  children: ReactNode
}

/** 브라우저의 dialog를 써서 초점 가두기와 돌려주기를 맡긴다. 화면에 있는 동안 열려 있다. */
export function Dialog({ title, onClose, isInstant = false, children }: DialogProps) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  // 화면에서 빠지기 전에 닫아야 브라우저가 열기 전의 자리로 초점을 돌려준다.
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={isInstant ? 'dialog dialog-instant' : 'dialog'}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        onClose?.()
      }}
      onKeyDown={(event) => {
        // 브라우저는 취소를 두 번 막으면 닫아 버린다. 닫을 수 없는 대화상자는 키부터 막는다.
        if (event.key === 'Escape' && !onClose) event.preventDefault()
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose?.()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2 id={id}>{title}</h2>
          {onClose && (
            <button type="button" className="icon-button" aria-label={t.common.close} onClick={onClose}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </header>
        {children}
      </div>
    </dialog>
  )
}
