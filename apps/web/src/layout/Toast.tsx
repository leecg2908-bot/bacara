import { createContext, use, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useReadable, useServices } from '../app/ServicesContext.ts'
import { ignoreHeldEnter } from '../components/heldEnter.ts'
import { isDialogOpen } from '../dialogs/openDialogs.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { Readable } from '../state/types.ts'
import { keepFocus } from './keepFocus.ts'
import './toast.css'

export const TOAST_MS = 8000
/** 되돌릴 수 있는 알림이 이보다 많이 쌓이면 화면을 덮으므로 가장 오래된 것부터 확정한다. */
const MAX_UNDO = 3

/** replace: 슈의 판을 통째로 바꿈, new-shoe: 새 슈를 시작함, cleared: 기기의 기록을 모두 지움 */
type ToastKind = 'replace' | 'new-shoe' | 'cleared'

interface ToastOptions {
  message: string
  onUndo?: () => void
  /** 되돌리지 않고 사라졌을 때. 삭제처럼 뒤늦게 확정할 일을 한다. */
  onExpire?: () => void
  /** 앞의 일을 되돌려도 소용없게 만드는 일. 그런 앞 알림은 바로 거둔다. */
  kind?: ToastKind
  /** 사용자가 누르지 않았는데 뜨는 알림. 볼 수 없는 동안에는 시간을 세지 않는다. */
  auto?: boolean
  /** 키보드로 한 일. 알림은 문서의 끝에 있어 시간 안에 가기 어려우므로 되돌리기에 초점을 두고, 그냥 떠나면 이것을 불러 돌려준다. */
  onLeave?: (() => void) | undefined
}
type ShownToast = ToastOptions & { key: number }

const isOutdated = (before: ToastOptions, kind: ToastKind | undefined) =>
  kind === 'cleared' || (kind !== undefined && before.kind === kind) || (kind === 'new-shoe' && before.kind === 'replace')

const NEVER: Readable<boolean> = { getSnapshot: () => false, subscribe: () => () => {} }
const isTabHidden: Readable<boolean> = {
  getSnapshot: () => document.hidden,
  subscribe(listener) {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
}

const ToastContext = createContext<{ show(options: ToastOptions): void } | null>(null)

export function useToast() {
  const toast = use(ToastContext)
  if (!toast) throw new Error('ToastProvider가 없습니다.')
  return toast
}

/** 화면을 옮겨도 남아 있도록 라우터 바깥에 둔다. 되돌리기가 있는 알림은 새 알림이 떠도 제 시간을 채운다. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { android } = useServices()
  const [toasts, setToasts] = useState<readonly ShownToast[]>([])
  /** 가리키는 알림과 초점이 있는 알림. 둘은 따로 떠난다. 사라질 때는 떠났다는 이벤트가 오지 않으므로 화면에 있는 것만 친다. */
  const [hovered, setHovered] = useState<ShownToast | null>(null)
  const [focused, setFocused] = useState<ShownToast | null>(null)
  const isHeld = toasts.some((toast) => toast === hovered || toast === focused)
  const shown = useRef(toasts)
  const sequence = useRef(0)

  // 안드로이드의 떠 있는 창이나 다른 탭을 보는 동안에는 보이지 않고, 대화상자가 열려 있으면 뒤에 깔려 누를 수 없다.
  const isAway = useReadable(android?.isFloating ?? NEVER)
  const isHidden = useReadable(isTabHidden)
  const isCovered = useReadable(isDialogOpen)
  const isUnseen = isAway || isHidden || isCovered

  const update = useCallback((next: readonly ShownToast[]) => {
    shown.current = next
    setToasts(next)
  }, [])

  const show = useCallback(
    (options: ToastOptions) => {
      const before = shown.current
      const kept = before.filter((toast) => toast.onUndo && !isOutdated(toast, options.kind)).slice(options.onUndo ? 1 - MAX_UNDO : 0)
      update([...kept, { ...options, key: ++sequence.current }])
      for (const toast of before) if (!kept.includes(toast)) toast.onExpire?.()
    },
    [update],
  )

  const finish = useCallback(
    (toast: ShownToast, undo: boolean) => {
      if (!shown.current.includes(toast)) return
      update(shown.current.filter((item) => item !== toast))
      if (undo) toast.onUndo?.()
      else toast.onExpire?.()
    },
    [update],
  )

  const value = useMemo(() => ({ show }), [show])
  return (
    <ToastContext value={value}>
      {children}
      {/* 새로 뜬 것만 읽는다. */}
      <div className="toast-region" role="status" aria-atomic="false">
        {toasts.map((toast) => (
          <Toast
            key={toast.key}
            toast={toast}
            isPaused={isHeld || (isUnseen && toast.auto === true)}
            onHover={(isOn) => setHovered(isOn ? toast : null)}
            onFocus={(isOn) => setFocused(isOn ? toast : null)}
            onFinish={finish}
          />
        ))}
      </div>
    </ToastContext>
  )
}

interface ToastProps {
  toast: ShownToast
  isPaused: boolean
  /** 가리키거나 초점이 있는 동안에는 모두 멈춘다. 하나가 사라지면 누르려던 버튼의 자리가 바뀐다. */
  onHover: (isHovered: boolean) => void
  onFocus: (isFocused: boolean) => void
  onFinish: (toast: ShownToast, undo: boolean) => void
}

function Toast({ toast, isPaused, onHover, onFocus, onFinish }: ToastProps) {
  const { t } = useI18n()
  const { onLeave } = toast
  const undoButton = useRef<HTMLButtonElement>(null)
  const hasLeft = useRef(false)
  const isKeyboard = onLeave !== undefined
  useLayoutEffect(() => {
    const button = undoButton.current
    if (isKeyboard) button?.focus()
    // 초점이 있는 채로 사라지면(되돌리기를 누름, 새 알림에 밀림) 본문에 둔다.
    return () => {
      if (button && document.activeElement === button) requestAnimationFrame(keepFocus)
    }
  }, [isKeyboard])

  const expire = useEffectEvent(() => {
    // 다른 창을 보는 사이에 끝나면 초점이 이 버튼에 남아 있다.
    if (document.activeElement === undoButton.current) onLeave?.()
    onFinish(toast, false)
  })
  useEffect(() => {
    if (isPaused) return
    const timer = setTimeout(expire, TOAST_MS)
    return () => clearTimeout(timer)
  }, [isPaused])

  return (
    <div
      className="toast"
      // 멈춰 있는 포인터 아래에 새로 뜬 알림에는 React가 onPointerEnter를 부르지 않는다.
      onPointerOver={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onFocus={() => onFocus(true)}
      onBlur={() => onFocus(false)}
      onKeyDown={(event) => {
        ignoreHeldEnter(event)
        // 한 번만 돌려준다. 다시 찾아왔을 때는 Tab이 원래 순서대로 움직여야 한다.
        if (!onLeave || hasLeft.current || (event.key !== 'Tab' && event.key !== 'Escape')) return
        hasLeft.current = true
        event.preventDefault()
        onLeave()
      }}
    >
      <span>{toast.message}</span>
      {toast.onUndo && (
        <button ref={undoButton} type="button" className="button" onClick={() => onFinish(toast, true)}>
          {t.common.undo}
        </button>
      )}
    </div>
  )
}
