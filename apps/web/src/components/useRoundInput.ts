import { useState } from 'react'
import { MAX_ROUNDS } from '@scoreboard/core'
import type { Winner } from '@scoreboard/core'
import { useDevice, useRecorder, useServices, useSettings } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { RoundInput } from '../state/types.ts'

/** 문구가 아니라 무슨 일이 있었는지를 둔다. 그래야 언어를 바꾸면 따라 바뀐다. */
type Notice = { kind: 'limit' } | { kind: 'recorded'; number: number; winner: Winner } | { kind: 'undone'; count: number }

/** 기록판과 떠 있는 창이 함께 쓰는 결과 입력 */
export function useRoundInput() {
  const { t, format } = useI18n()
  const { recorder } = useServices()
  const { shoe, status, canUndo } = useRecorder()
  const { isWriter } = useDevice()
  const { haptics } = useSettings()
  const [notice, setNotice] = useState<Notice | null>(null)
  /** 같은 문구가 이어져도 화면 낭독기가 다시 읽도록, 알릴 때마다 새로 그리는 key */
  const [noticeKey, setNoticeKey] = useState(0)

  const roundCount = () => recorder.getSnapshot().shoe?.rounds.length ?? 0
  const tell = (next: Notice) => {
    setNotice(next)
    setNoticeKey((key) => key + 1)
  }
  /** 기록했으면 true */
  const record = (input: RoundInput): boolean => {
    const error = recorder.record(input)
    if (error) {
      if (error.reason === 'round-limit-exceeded') tell({ kind: 'limit' })
      return false
    }
    if (haptics) navigator.vibrate?.(15)
    tell({ kind: 'recorded', number: roundCount(), winner: input.winner })
    return true
  }
  const undo = () => {
    if (!recorder.dispatch({ type: 'undo' })) tell({ kind: 'undone', count: roundCount() })
  }

  const textOf = (value: Notice): string => {
    if (value.kind === 'limit') return format(t.board.limit, { limit: MAX_ROUNDS })
    if (value.kind === 'undone') return format(t.board.undone, { count: value.count })
    return format(t.board.recorded, { number: value.number, winner: t.common.winner[value.winner] })
  }
  // 되돌리거나 새 슈를 시작하면 판이 찼다는 말은 지난 이야기다.
  const isPast = notice?.kind === 'limit' && (shoe?.rounds.length ?? 0) < MAX_ROUNDS
  return {
    // 새 슈로 바뀌는 잠깐은 막지 않는다. 막으면 초점을 잃고, 그사이 누른 것은 recorder가 거른다.
    disabled: !isWriter || (status === 'loading' && !shoe),
    canUndo,
    record,
    undo,
    notice: { key: noticeKey, text: notice && !isPast ? textOf(notice) : '', isError: notice?.kind === 'limit' && !isPast },
  }
}
