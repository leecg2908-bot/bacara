import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useReadable, useServices } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import './toast.css'

export const TOAST_MS = 8000

interface ToastOptions {
  message: string
  onUndo?: () => void
  /** 되돌리지 않고 사라졌을 때. 삭제처럼 뒤늦게 확정할 일을 한다. */
  onExpire?: () => void
  /** 사용자가 누르지 않았는데 뜨는 알림. 되돌릴 시간이 남은 일이 있으면 그 뒤에 보여 준다. */
  auto?: boolean
}

const NEVER = { getSnapshot: () => false, subscribe: () => () => {} }

const ToastContext = createContext<{ show(options: ToastOptions): void } | null>(null)

export function useToast() {
  const toast = use(ToastContext)
  if (!toast) throw new Error('ToastProvider가 없습니다.')
  return toast
}

/** 화면을 옮겨도 남아 있도록 라우터 바깥에 둔다. 한 번에 하나만 보여 준다. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const { android } = useServices()
  const isAway = useReadable(android?.isFloating ?? NEVER)
  const [toast, setToast] = useState<(ToastOptions & { key: number }) | null>(null)
  const [held, setHeld] = useState(false)
  const current = useRef<ToastOptions | null>(null)
  const sequence = useRef(0)
  const waiting = useRef<ToastOptions[]>([])

  const present = useCallback((options: ToastOptions) => {
    current.current = options
    setToast({ ...options, key: ++sequence.current })
  }, [])

  const finish = useCallback((undo: boolean) => {
    const options = current.current
    current.current = null
    setToast(null)
    setHeld(false)
    if (undo) options?.onUndo?.()
    else options?.onExpire?.()
    const next = current.current ? undefined : waiting.current.shift()
    if (next) present(next)
  }, [present])

  const show = useCallback((options: ToastOptions) => {
    // 밀어내면 앞 알림의 일(삭제 등)이 그 자리에서 확정된다.
    if (options.auto && current.current?.onExpire) {
      waiting.current.push(options)
      return
    }
    current.current?.onExpire?.()
    present(options)
  }, [present])

  // 안드로이드에서 떠 있는 창이 앱을 덮은 사이에 저절로 뜬 알림은 돌아와야 보이므로 시간을 세지 않는다.
  const isPaused = held || (isAway && toast?.auto === true)
  useEffect(() => {
    if (!toast || isPaused) return
    const timer = setTimeout(() => finish(false), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast, isPaused, finish])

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
