import { useEffect, useRef } from 'react'
import { shoesToJson } from '@scoreboard/core'
import { useCapture, useDevice, useReadable, useRecorder, useServices } from '../app/ServicesContext.ts'
import { applyAppUpdate, appUpdateReady, cancelAppUpdate } from '../appUpdate.ts'
import { CaptureStatus } from '../components/CaptureStatus.tsx'
import { fileName } from '../downloadFile.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { Link, useLocation } from '../router.tsx'
import { useSaveFile } from '../useSaveFile.ts'
import { useKeepFocus } from './keepFocus.ts'
import './alerts.css'

export function SaveErrorAlert() {
  const { t, shoeName } = useI18n()
  const { android, recorder } = useServices()
  const { shoe, needsClaim } = useRecorder()
  const saveFile = useSaveFile()
  if (useDevice().saveState !== 'failed') return null
  return (
    <div className="alert alert-danger" role="alert">
      <div>
        <strong>{t.common.save.errorTitle}</strong>
        <p>{needsClaim ? t.common.save.claimBody : android ? t.android.notSaved : t.common.save.errorBody}</p>
      </div>
      <div className="alert-actions">
        {!needsClaim && (
          <button type="button" className="button" onClick={() => void recorder.retrySave()}>
            {t.common.save.retry}
          </button>
        )}
        {shoe && (
          <button
            type="button"
            className="button"
            onClick={() => saveFile(fileName(shoeName(shoe), 'json'), shoesToJson([shoe]), 'application/json')}
          >
            {t.common.save.exportJson}
          </button>
        )}
      </div>
    </div>
  )
}

export function WriterBanner() {
  const { t } = useI18n()
  const { device } = useServices()
  if (useDevice().isWriter) return null
  return (
    // 버튼이 소리 없이 꺼지므로 읽기 전용이 된 것을 낭독기에도 알린다. 급한 오류는 아니라 status로 둔다.
    <div className="alert alert-warn" role="status">
      <div>
        <strong>{t.common.writer.title}</strong>
        <p>{t.common.writer.body}</p>
      </div>
      <button type="button" className="button" onClick={() => void device.claimWriter()}>
        {t.common.writer.claim}
      </button>
    </div>
  )
}

/** 상태 줄이 없는 화면에서도 자동 기록이 멈춘 것을 알린다. 8초 뒤에 사라지는 알림(toast)으로는 놓칠 수 있다. */
export function CaptureNotice() {
  const { t } = useI18n()
  const { state } = useCapture()
  const { pathname } = useLocation()
  const notice = useRef<HTMLDivElement>(null)
  useKeepFocus(notice)
  if ((state !== 'hold' && state !== 'lost') || pathname === '/capture') return null
  return (
    <div ref={notice} className={`alert alert-sticky ${state === 'hold' ? 'alert-warn' : 'alert-danger'}`} role="alert">
      <CaptureStatus state={state} />
      <Link to={state === 'hold' ? '/?review=1' : '/capture'} className="button">
        {state === 'hold' ? t.auto.review : t.auto.reconnect}
      </Link>
    </div>
  )
}

/** 새로고침하면 저장하지 못한 기록을 잃거나 화면 공유가 끊기므로 그때는 권하지 않는다. */
export function UpdateNotice() {
  const { t } = useI18n()
  const { saveState } = useDevice()
  const { state } = useCapture()
  const isReady = useReadable(appUpdateReady)
  const isSharing = state !== 'idle' && state !== 'lost'
  const isShown = isReady && saveState === 'saved' && !isSharing
  // 누른 뒤 새 버전이 켜지기 전에 알림이 사라지면 그만둔다. 나중에 기록하는 중에 새로고침되면 안 된다.
  useEffect(() => cancelAppUpdate, [isShown])
  if (!isShown) return null
  return (
    <div className="alert">
      <p>{t.common.update.ready}</p>
      <button type="button" className="button" onClick={applyAppUpdate}>
        {t.common.update.apply}
      </button>
    </div>
  )
}
