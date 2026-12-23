import { useI18n } from '../../i18n/useI18n.ts'
import '../../layout/alerts.css'

export function LoadFailure({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="alert alert-danger" role="alert">
      <strong>{t.shoes.loadError}</strong>
      <button type="button" className="button" onClick={onRetry}>
        {t.shoes.retry}
      </button>
    </div>
  )
}
