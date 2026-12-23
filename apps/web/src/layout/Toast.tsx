import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import './toast.css'

export const TOAST_MS = 8000

interface ToastOptions {
  message: string
  onUndo?: () => void
  /** 되돌리지 않고 사라졌을 때. 삭제처럼 뒤늦게 확정할 일을 한다. */
  onExpire?: () => void
}

const ToastContext = createContext<{ show(options: ToastOptions): void } | null>(null)

export function useToast() {
  const toast = use(ToastContext)
  if (!toast) throw new Error('ToastProvider가 없습니다.')
  return toast
}

/** 화면을 옮겨도 남아 있도록 라우터 바깥에 둔다. 한 번에 하나만 보여 준다. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [toast, setToast] = useState<(ToastOptions & { key: number }) | null>(null)
  const [held, setHeld] = useState(false)
  const current = useRef<ToastOptions | null>(null)
  const sequence = useRef(0)

  const finish = useCallback((undo: boolean) => {
    const options = current.current
    current.current = null
    setToast(null)
    setHeld(false)
    if (undo) options?.onUndo?.()
    else options?.onExpire?.()
  }, [])

  const show = useCallback((options: ToastOptions) => {
    current.current?.onExpire?.()
    current.current = options
    setToast({ ...options, key: ++sequence.current })
  }, [])

  useEffect(() => {
    if (!toast || held) return
    const timer = setTimeout(() => finish(false), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast, held, finish])

  const value = useMemo(() => ({ show }), [show])
  return (
    <ToastContext value={value}>
      {children}
      <div className="toast-region" role="status">
        {toast && (
          <div
            className="toast"
            key={toast.key}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <span>{toast.message}</span>
            {toast.onUndo && (
              <button type="button" className="button" onClick={() => finish(true)}>
                {t.common.undo}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext>
  )
}
