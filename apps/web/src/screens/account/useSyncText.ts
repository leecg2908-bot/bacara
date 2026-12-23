import { useDevice, useSync } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'

/** 로그인한 동안의 동기화 상태 문구. 계정 화면과 슈 기록이 같은 말을 쓴다. */
export function useSyncText(): string {
  const { t, format, dateTime } = useI18n()
  const words = t.account.sync
  const { state, lastSyncedAt } = useSync()
  const { isOnline } = useDevice()
  if (!isOnline) return words.offline
  if (state === 'failed') return words.failed
  if (state === 'syncing') return words.syncing
  return lastSyncedAt === undefined ? words.waiting : format(words.last, { time: dateTime(lastSyncedAt) })
}
