import { useId } from 'react'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'

export type PickState = 'ready' | 'waiting' | 'blocked' | 'failed'

export function ScreenPicker({ state, onSelect }: { state: PickState; onSelect: () => void }) {
  const { t } = useI18n()
  const { android } = useServices()
  const words = t.capture.pick
  const id = useId()
  return (
    <section className="panel capture-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      {android ? (
        <>
          <p>{t.android.pick.body}</p>
          <p>{t.android.pick.oneApp}</p>
        </>
      ) : (
        <>
          <p>{words.body}</p>
          <p className="muted">{words.tabHint}</p>
          <p className="muted">{words.browsers}</p>
        </>
      )}
      <p className="capture-privacy">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 7.5h9v6h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5" />
        </svg>
        {t.capture.privacy}
      </p>
      <div className="capture-actions">
        <button type="button" className="button button-primary" disabled={state === 'waiting'} onClick={onSelect}>
          {words.select}
        </button>
        <PickMessage state={state} />
      </div>
    </section>
  )
}

/** 화면을 고르는 동안의 안내와 고르지 못한 이유 */
export function PickMessage({ state }: { state: PickState }) {
  const { t } = useI18n()
  const { android } = useServices()
  const words = t.capture.pick
  return (
    <>
      <p role="status">{state === 'waiting' && (android ? t.android.pick : words).waiting}</p>
      {(state === 'blocked' || state === 'failed') && (
        <p className="alert alert-danger" role="alert">
          {words[state]}
        </p>
      )}
    </>
  )
}
