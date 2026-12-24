import { useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { useReadable } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { keepFocus } from '../layout/keepFocus.ts'
import { navigate } from '../router.tsx'
import type { AndroidApp } from '../state/types.ts'
import { AndroidWindow } from './AndroidWindow.tsx'
import { FloatingContext } from './FloatingContext.ts'

/** 안드로이드에서는 앱이 뒤로 가면 같은 웹 화면이 떠 있는 창으로 옮겨진다. 창을 새로 열지 않고 화면 위를 창 내용으로 덮는다. */
export function AndroidFloating({ android, children }: { android: AndroidApp; children: ReactNode }) {
  const isFloating = useReadable(android.isFloating)
  const value = useMemo(
    () => ({
      isOpen: isFloating,
      // 권한이 왜 필요한지는 화면 연결이 설명한다.
      open: () => (android.canOverlay.getSnapshot() ? android.leave() : navigate('/capture')),
      close: () => android.closeWindow(),
      showApp: () => android.openApp(),
    }),
    [android, isFloating],
  )
  return (
    <FloatingContext value={value}>
      {/* 화면을 내리면 화면 연결이 맞추던 연결을 끝내므로 덮기만 한다. */}
      {children}
      {isFloating && (
        <Cover>
          <AndroidWindow />
        </Cover>
      )}
    </FloatingContext>
  )
}

/** 앱에 대화상자가 열려 있어도 창이 눌리도록 그보다 위에 띄운다. 사용자가 앱으로 돌아올 때까지 닫히지 않는다. */
function Cover({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  // 화면에서 빠지기 전에 닫아야 브라우저가 앱에서 보던 자리로 초점을 돌려준다.
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => {
      dialog?.close()
      // 창에서 다른 화면을 열었으면 돌려줄 자리가 이미 없다.
      requestAnimationFrame(keepFocus)
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="float-cover"
      aria-label={t.floating.title}
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        // 브라우저는 취소를 두 번 막으면 닫아 버리므로 키부터 막는다.
        if (event.key === 'Escape') event.preventDefault()
      }}
      onClose={({ currentTarget }) => {
        if (currentTarget.isConnected && !currentTarget.open) currentTarget.showModal()
      }}
    >
      {children}
    </dialog>
  )
}
