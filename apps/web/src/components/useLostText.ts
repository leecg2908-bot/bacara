import type { LostReason } from '@scoreboard/vision'
import { useServices } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'

/** 화면 연결이 끊긴 이유 */
export function useLostText() {
  const { t } = useI18n()
  const { android } = useServices()
  return (reason: LostReason) => (android && reason === 'system' ? t.android.systemEnded : t.auto.lost[reason])
}
