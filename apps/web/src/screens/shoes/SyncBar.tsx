import { useAccount, useDevice, useReadable, useSync } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { Link } from '../../router.tsx'
import { removedMark } from '../../sync/accountService.ts'
import { SyncText } from '../account/SyncText.tsx'
import { useSyncNow } from '../account/useSyncNow.ts'

/** 슈 기록 위쪽의 동기화 상태. 기록 자체는 언제나 이 기기에 먼저 저장된다. */
export function SyncBar() {
  const { t } = useI18n()
  const words = t.account.sync
  const account = useAccount()
  const { state } = useSync()
  const { isOnline } = useDevice()
  const { isAsked, isRunning, syncNow } = useSyncNow()
  const isRemoved = useReadable(removedMark) && account.status !== 'signed-out'

  if (isRemoved) {
    return (
      <div className="sync-bar sync-bar-warn">
        <p>{t.account.remove.unfinished}</p>
        <Link to="/account" className="button">
          {t.account.remove.unfinishedTitle}
        </Link>
      </div>
    )
  }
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
  // 다시 시도하는 동안에도 누른 버튼을 그 자리에 둔다.
  const failed = (state === 'failed' || isRunning) && isOnline
  return (
    <div className={failed ? 'sync-bar sync-bar-warn' : 'sync-bar'}>
      <SyncText isAsked={isAsked} />
      {failed && (
        <button type="button" className="button" disabled={isRunning} onClick={() => void syncNow()}>
          {t.shoes.retry}
        </button>
      )}
    </div>
  )
}
