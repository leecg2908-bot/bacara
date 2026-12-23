import { useAccount, useDevice, useServices, useSync } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'
import { useSyncText } from '../account/useSyncText.ts'

/** 슈 기록 위쪽의 동기화 상태. 기록 자체는 언제나 이 기기에 먼저 저장된다. */
export function SyncBar() {
  const { t } = useI18n()
  const words = t.account.sync
  const { sync: service } = useServices()
  const account = useAccount()
  const { state } = useSync()
  const { isOnline } = useDevice()
  const text = useSyncText()

  if (account.status !== 'signed-in') {
    const expired = account.status === 'expired'
    return (
      <div className={expired ? 'sync-bar sync-bar-warn' : 'sync-bar'}>
        <p>{expired ? words.expired : words.off}</p>
        <Link to="/account" className="button">
          {expired ? words.signInAgain : words.enable}
        </Link>
      </div>
    )
  }
  const failed = state === 'failed' && isOnline
  return (
    <div className={failed ? 'sync-bar sync-bar-warn' : 'sync-bar'}>
      <p role="status">{text}</p>
      {failed && (
        <button type="button" className="button" onClick={() => void service.syncNow()}>
          {t.shoes.retry}
        </button>
      )}
    </div>
  )
}
