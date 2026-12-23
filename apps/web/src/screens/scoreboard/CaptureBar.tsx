import { useRef } from 'react'
import { useCapture, useServices } from '../../app/ServicesContext.ts'
import { CaptureStatus } from '../../components/CaptureStatus.tsx'
import { useLostText } from '../../components/useLostText.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, useKeepFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Link, navigate } from '../../router.tsx'

const LOOKS: Partial<Record<string, string>> = { hold: 'capture-bar-hold alert-sticky', lost: 'alert-danger alert-sticky' }

/** 자동 인식의 상태와 지금 할 수 있는 일. 수동 입력 중에는 자리를 차지하지 않는다. */
export function CaptureBar() {
  const { t } = useI18n()
  const { capture, android } = useServices()
  const { state, holdReason, lostReason, isCovered } = useCapture()
  const lostText = useLostText()
  const toast = useToast()
  const words = t.auto
  const bar = useRef<HTMLElement>(null)
  useKeepFocus(bar)
  // 맞추는 중에 화면 연결을 나오면 연결이 곧 끝난다.
  if (state === 'idle' || state === 'calibrating' || state === 'syncing') return null

  // 앱이 라이브 앱을 가리고 있다. PC에서는 생기지 않는다.
  const isAway = android && isCovered && state === 'tracking'
  const reason = isAway ? t.android.paused.body : state === 'hold' ? holdReason && words.hold[holdReason] : lostReason && lostText(lostReason)
  const stop = () => {
    capture.stop()
    requestAnimationFrame(keepFocus)
  }
  return (
    <section ref={bar} className={`alert capture-bar ${isAway ? 'capture-bar-away' : (LOOKS[state] ?? '')}`} aria-label={words.label}>
      {/* 상태가 바뀌면 화면 낭독기가 이 안의 문구만 읽는다. */}
      <div className="capture-bar-status" role="status">
        <CaptureStatus state={state} isPaused={isCovered} />
        {reason && <p>{reason}</p>}
      </div>
      <div className="alert-actions">
        {isAway && (
          <button type="button" className="button button-primary" onClick={android.leave}>
            {t.android.paused.go}
          </button>
        )}
        {state === 'hold' && (
          <button type="button" className="button capture-bar-review" onClick={() => navigate('/?review=1')}>
            {words.review}
          </button>
        )}
        {state === 'lost' ? (
          <>
            <Link to="/capture" className="button button-primary">
              {words.reconnect}
            </Link>
            <button type="button" className="button" onClick={stop}>
              {words.manual}
            </button>
          </>
        ) : (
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
      </div>
    </section>
  )
}
