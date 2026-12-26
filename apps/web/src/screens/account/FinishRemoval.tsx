import { useId, useState } from 'react'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, returnFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'

/** 서버 계정은 지웠고 이 기기의 정리만 남았을 때. 다시 로그인하면 새 계정이 생기므로 로그인 화면 대신 보여 준다. */
export function FinishRemoval() {
  const { t } = useI18n()
  const words = t.account.remove
  const { account } = useServices()
  const toast = useToast()
  const [hasFailed, setHasFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const id = useId()

  const finish = async () => {
    const pressed = document.activeElement
    setBusy(true)
    setHasFailed(false)
    try {
      await account.remove()
      toast.show({ message: words.done })
      requestAnimationFrame(keepFocus)
    } catch {
      setHasFailed(true)
      setBusy(false)
      returnFocus(pressed)
    }
  }

  return (
    <section className="panel account-section" aria-labelledby={id}>
      <h2 id={id}>{words.unfinishedTitle}</h2>
      <p>{words.unfinished}</p>
      {hasFailed && (
        <p className="account-error" role="alert">
          {t.account.error.storage}
        </p>
      )}
      <div className="account-actions">
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void finish()}>
          {words.finish}
        </button>
      </div>
    </section>
  )
}
