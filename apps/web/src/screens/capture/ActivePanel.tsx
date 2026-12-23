import { useCapture, useServices } from '../../app/ServicesContext.ts'
import { CaptureStatus } from '../../components/CaptureStatus.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Link } from '../../router.tsx'

export function ActivePanel() {
  const { t } = useI18n()
  const { capture, android } = useServices()
  const { state, holdReason, isCovered } = useCapture()
  const toast = useToast()
  // 화면을 나눠 라이브 앱과 나란히 보면 앱이 앞에 있어도 가려지지 않고 계속 읽는다.
  const isAway = android && isCovered && state === 'tracking'
  const stop = () => {
    capture.stop()
    toast.show({ message: t.auto.stopped })
  }
  return (
    <section className="panel capture-section">
      <div className="capture-hint" role="status">
        <h2>
          <CaptureStatus state={state} isPaused={isCovered} />
        </h2>
        {/* 확인 요청으로 멈춘 동안에는 계속된다고 말하지 않는다. */}
        <p>{holdReason ? t.auto.hold[holdReason] : isAway ? t.android.paused.body : (android ? t.android : t.capture).active.body}</p>
      </div>
      <div className="capture-actions">
        {isAway && (
          <button type="button" className="button button-primary" onClick={android.leave}>
            {t.android.paused.go}
          </button>
        )}
        <Link to="/" className={isAway ? 'button' : 'button button-primary'}>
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
