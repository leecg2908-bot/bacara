import { MAX_ROUNDS } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import type { CaptureError } from '../state/types.ts'

/** 자동 인식의 결과를 기록에 반영하지 못한 이유를 사용자의 말로 바꾼다. */
export function useCaptureErrorText(): (error: CaptureError) => string {
  const { t, format } = useI18n()
  return ({ reason }) => {
    switch (reason) {
      case 'not-writer':
        return t.common.writer.title
      case 'round-limit-exceeded':
        return format(t.board.limit, { limit: MAX_ROUNDS })
      case 'save-failed':
        return t.auto.error.saveFailed
      case 'ended':
        return t.auto.error.ended
      default:
        return t.auto.error.other
    }
  }
}
