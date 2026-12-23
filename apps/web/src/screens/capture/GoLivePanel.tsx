import { useId } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'

/** 안드로이드에서 화면을 골랐지만 라이브 화면은 아직 받지 못했다. 앱이 앞에 있으면 앱만 찍힌다. */
export function GoLivePanel({ onGo }: { onGo: () => void }) {
  const { t } = useI18n()
  const words = t.android.live
  const id = useId()
  return (
    <section className="panel capture-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <p>{words.body}</p>
      <p className="muted">{words.hint}</p>
      <div className="capture-actions">
        <button type="button" className="button button-primary" onClick={onGo}>
          {words.go}
        </button>
      </div>
    </section>
  )
}
