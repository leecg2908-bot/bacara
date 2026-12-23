import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'

/** 안드로이드에서 화면을 고르기 전에 두 권한이 왜 필요한지 알린다. 켜고 돌아오면 이 화면은 사라진다. */
export function AndroidPermission({ appName, onOpen }: { appName: string; onOpen: () => void }) {
  const { t, format } = useI18n()
  const words = t.android.permission
  const [isAsked, setAsked] = useState(false)
  const id = useId()
  const manual = useRef<HTMLAnchorElement>(null)
  // 안내가 끼어들면 작은 휴대폰에서는 버튼이 아래 탭 뒤로 밀린다.
  useEffect(() => {
    if (isAsked) manual.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isAsked])
  const open = () => {
    setAsked(true)
    onOpen()
  }
  return (
    <section className="panel capture-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <div className="capture-hint">
        <h3>{words.overlay}</h3>
        <p>{words.overlayWhy}</p>
      </div>
      <div className="capture-hint">
        <h3>{words.capture}</h3>
        <p>{words.captureWhy}</p>
      </div>
      <p className="muted">{format(words.howTo, { app: appName })}</p>
      <div role="status">{isAsked && <p className="alert alert-warn">{words.stillOff}</p>}</div>
      <div className="capture-actions">
        <button type="button" className="button button-primary" onClick={open}>
          {words.open}
        </button>
        <Link to="/" className="button" ref={manual}>
          {words.manual}
        </Link>
      </div>
    </section>
  )
}
