import type { ReactNode } from 'react'
import { useCapture, useServices } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'

/** 끌기 어려운 사람도 창을 옮길 수 있게 한다 (WCAG 2.5.7). children은 이름 앞에 놓을 그림 */
export function MoveButton({ className = 'button', children }: { className?: string; children?: ReactNode }) {
  const { t } = useI18n()
  const { android } = useServices()
  const { state, region } = useCapture()
  // 맞추는 동안의 영역은 찾기 시작하는 자리일 수 있어 피할 곳으로 주지 않는다.
  const board = state === 'calibrating' ? undefined : region
  return (
    <button type="button" className={className} onClick={() => android?.moveWindow(board)}>
      {children}
      {t.floating.move}
    </button>
  )
}
