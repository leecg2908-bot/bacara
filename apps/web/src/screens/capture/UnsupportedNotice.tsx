import type { ReactNode } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'

interface UnsupportedNoticeProps {
  /** browser: 화면 공유가 없는 브라우저, black: 검게 나오는 화면, off: 잠시 끈 프로필 */
  reason: 'browser' | 'black' | 'off'
  /** 기록판으로 가는 것 말고 할 수 있는 일 */
  children?: ReactNode
}

/** 검게 나오는 화면을 읽는 다른 방법은 안내하지 않는다. */
export function UnsupportedNotice({ reason, children }: UnsupportedNoticeProps) {
  const { t } = useI18n()
  const words = t.capture.unsupported
  return (
    <div className="alert alert-warn" role="alert">
      <div>
        <strong>{words[reason]}</strong>
        <p>{words[`${reason}Body`]}</p>
      </div>
      <div className="alert-actions">
        {children}
        <Link to="/" className="button">
          {t.capture.backToBoard}
        </Link>
      </div>
    </div>
  )
}
