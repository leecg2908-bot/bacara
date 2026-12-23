import { shoesToJson } from '@scoreboard/core'
import { useDevice, useRecorder, useServices } from '../app/ServicesContext.ts'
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
