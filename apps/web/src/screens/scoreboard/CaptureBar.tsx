import { useCapture, useServices } from '../../app/ServicesContext.ts'
import { CaptureStatus } from '../../components/CaptureStatus.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Link, navigate } from '../../router.tsx'
import { keepFocus } from './keepFocus.ts'

const LOOKS: Partial<Record<string, string>> = { hold: 'capture-bar-hold', lost: 'alert-danger' }

/** 자동 인식의 상태와 지금 할 수 있는 일. 수동 입력 중에는 자리를 차지하지 않는다. */
export function CaptureBar() {
  const { t } = useI18n()
  const { capture } = useServices()
  const { state, holdReason, lostReason } = useCapture()
  const toast = useToast()
  const words = t.auto
  if (state === 'idle') return null

  const reason = state === 'hold' ? holdReason && words.hold[holdReason] : state === 'lost' ? lostReason && words.lost[lostReason] : null
  const stop = () => {
    capture.stop()
    keepFocus()
  }
  return (
    <section className={`alert capture-bar ${LOOKS[state] ?? ''}`} aria-label={words.label}>
      {/* 상태가 바뀌면 화면 낭독기가 이 안의 문구만 읽는다. */}
      <div className="capture-bar-status" role="status">
        <CaptureStatus state={state} />
        {reason && <p>{reason}</p>}
      </div>
      <div className="alert-actions">
        {state === 'tracking' && (
          <button
            type="button"
            className="button"
            onClick={() => {
              stop()
              toast.show({ message: words.stopped })
            }}
          >
            {words.stop}
          </button>
        )}
        {state === 'hold' && (
          <button type="button" className="button" onClick={() => navigate('/?review=1')}>
            {words.review}
          </button>
        )}
        {state === 'lost' && (
          <>
            <Link to="/capture" className="button button-primary">
              {words.reconnect}
            </Link>
            <button type="button" className="button" onClick={stop}>
              {words.manual}
            </button>
          </>
        )}
        {(state === 'calibrating' || state === 'syncing') && (
          <Link to="/capture" className="button">
            {words.resumeSetup}
          </Link>
        )}
      </div>
    </section>
  )
}
