import { shoesToJson } from '@scoreboard/core'
import { useDevice, useReadable, useRecorder, useServices } from '../app/ServicesContext.ts'
import { applyAppUpdate, appUpdateReady } from '../appUpdate.ts'
import { downloadFile, fileName } from '../downloadFile.ts'
import { useI18n } from '../i18n/useI18n.ts'
import './alerts.css'

export function SaveErrorAlert() {
  const { t, shoeName } = useI18n()
  const { recorder } = useServices()
  const { shoe } = useRecorder()
  if (useDevice().saveState !== 'failed') return null
  return (
    <div className="alert alert-danger" role="alert">
      <div>
        <strong>{t.common.save.errorTitle}</strong>
        <p>{t.common.save.errorBody}</p>
      </div>
      <div className="alert-actions">
        <button type="button" className="button" onClick={() => void recorder.retrySave()}>
          {t.common.save.retry}
        </button>
        {shoe && (
          <button
            type="button"
            className="button"
            onClick={() => downloadFile(fileName(shoeName(shoe), 'json'), shoesToJson([shoe]), 'application/json')}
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
    <div className="alert alert-warn">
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

/** 저장하지 못한 기록이 있으면 새로고침으로 잃을 수 있어 권하지 않는다. */
export function UpdateNotice() {
  const { t } = useI18n()
  const { saveState } = useDevice()
  if (!useReadable(appUpdateReady) || saveState !== 'saved') return null
  return (
    <div className="alert">
      <p>{t.common.update.ready}</p>
      <button type="button" className="button" onClick={applyAppUpdate}>
        {t.common.update.apply}
      </button>
    </div>
  )
}
