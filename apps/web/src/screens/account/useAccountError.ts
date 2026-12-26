import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { removedMark } from '../../sync/accountService.ts'
import { ApiError } from '../../sync/apiClient.ts'

/** 서버의 오류 코드를 화면 문구로 바꾼다. */
export function useAccountError(): (error: unknown) => string {
  const { t, format } = useI18n()
  const { account } = useServices()
  const words = t.account.error
  return (error) => {
    // 서버의 오류는 모두 ApiError다. 남은 것은 로그인 상태를 기기에 저장하지 못한 것이다.
    if (!(error instanceof ApiError)) {
      // 정리하지 않고 로그아웃했으면 표시가 남아 있어도 지운 계정의 일이 아니다.
      return removedMark.getSnapshot() && account.getSnapshot().status !== 'signed-out' ? t.account.remove.unfinished : words.storage
    }
    switch (error.code) {
      case 'NETWORK':
        return words.offline
      case 'EMAIL_UNAVAILABLE':
      case 'NOT_CONFIGURED':
        return words.mail
      case 'RATE_LIMITED':
        return format(words.rateLimited, { minutes: Math.max(1, Math.ceil((error.retryAfterMs ?? 60_000) / 60_000)) })
      case 'INVALID_REQUEST':
        return words.email
      case 'CODE_UNAVAILABLE':
        return words.codeUnavailable
      case 'INVALID_CODE':
        return error.attemptsRemaining ? format(words.code, { count: error.attemptsRemaining }) : words.codeUnavailable
      case 'UNAUTHENTICATED':
        return words.expired
      default:
        return words.server
    }
  }
}
