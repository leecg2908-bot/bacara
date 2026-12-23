import { useCapture, useServices } from '../../app/ServicesContext.ts'
import { CaptureStatus } from '../../components/CaptureStatus.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Link } from '../../router.tsx'

export function ActivePanel() {
  const { t } = useI18n()
  const { capture } = useServices()
  const { state, holdReason } = useCapture()
  const toast = useToast()
  const stop = () => {
    capture.stop()
    toast.show({ message: t.auto.stopped })
  }
  return (
    <section className="panel capture-section">
      <div className="capture-hint" role="status">
        <h2>
          <CaptureStatus state={state} />
        </h2>
        {/* 확인 요청으로 멈춘 동안에는 계속된다고 말하지 않는다. */}
        <p>{holdReason ? t.auto.hold[holdReason] : t.capture.active.body}</p>
      </div>
      <div className="capture-actions">
        <Link to="/" className="button button-primary">
          {t.capture.backToBoard}
        </Link>
        <button type="button" className="button" onClick={() => capture.adjustRegion()}>
          {t.capture.check.adjust}
        </button>
        <button type="button" className="button" onClick={stop}>
          {t.auto.stop}
        </button>
      </div>
    </section>
  )
}
