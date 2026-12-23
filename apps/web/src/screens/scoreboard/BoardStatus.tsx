import { useDevice, useRecorder } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'

export function BoardStatus() {
  const { t, format, shoeName } = useI18n()
  const { shoe } = useRecorder()
  const { saveState, isWriter } = useDevice()
  return (
    <div className="board-status">
      {shoe && <strong className="board-shoe">{shoeName(shoe)}</strong>}
      <span>{format(t.board.count, { count: shoe?.rounds.length ?? 0 })}</span>
      {/* 읽기 전용 탭은 저장하지 않으므로 저장 상태를 말하지 않는다. */}
      {isWriter && <span className={`save-state save-${saveState}`}>{t.common.save[saveState]}</span>}
    </div>
  )
}
