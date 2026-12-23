import { useI18n } from '../../i18n/useI18n.ts'
import { ApiError } from '../../sync/apiClient.ts'

/** 서버의 오류 코드를 화면 문구로 바꾼다. */
export function useAccountError(): (error: unknown) => string {
  const { t, format } = useI18n()
  const words = t.account.error
  return (error) => {
    if (!(error instanceof ApiError)) return words.server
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
