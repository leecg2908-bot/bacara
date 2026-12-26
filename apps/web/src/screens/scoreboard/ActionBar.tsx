import { useState } from 'react'
import { useCapture, useDevice, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { ignoreHeldEnter } from '../../components/heldEnter.ts'
import { NewShoeDialog } from '../../dialogs/NewShoeDialog.tsx'
import { features } from '../../features.ts'
import { useFloating } from '../../floating/FloatingContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'
import { navigate } from '../../router.tsx'

export function ActionBar() {
  const { t } = useI18n()
  const { recorder } = useServices()
  const { shoe, status } = useRecorder()
  const { isWriter, canCapture, canFloat } = useDevice()
  const { state } = useCapture()
  const floating = useFloating()
  const toast = useToast()
  /** 닫을지 묻고 있는 슈 */
  const [askedId, setAskedId] = useState<string | null>(null)
  // 묻는 사이에 슈가 바뀌거나(자동으로 시작한 새 슈, 다른 탭) 비면 잊는다. 남겨 두면 보지 않은 슈를 닫거나 다음 판을 넣을 때 저절로 열린다.
  if (askedId && (askedId !== shoe?.id || shoe.rounds.length === 0)) setAskedId(null)

  const start = async () => {
    setAskedId(null)
    const previousId = shoe?.id
    const { undo } = await recorder.startNewShoe()
    // 저장하지 못하면 슈가 바뀌지 않는다. 이유는 저장 실패 알림이 말한다.
    if (recorder.getSnapshot().shoe?.id === previousId) return
    toast.show({ message: t.board.newShoe.started, onUndo: () => void undo(), kind: 'new-shoe' })
  }
  const open = () => {
    if (shoe?.rounds.length) setAskedId(shoe.id)
    else toast.show({ message: t.board.newShoe.alreadyEmpty })
  }
  return (
    <div className="action-bar">
      {features.capture && canCapture && state === 'idle' && (
        <button type="button" className="button" disabled={!isWriter} onClick={() => navigate('/capture')}>
          {t.auto.start}
        </button>
      )}
      {features.floating && canFloat && (
        // 브라우저는 누른 처리 안에서 바로 열 때만 창을 허락한다. 두 번 클릭하면 두 번째는 글자가 바뀐 버튼으로 들어오므로 뺀다.
        <button
          type="button"
          className="button"
          onKeyDown={ignoreHeldEnter}
          onClick={(event) => event.detail < 2 && (floating.isOpen ? floating.close() : floating.open())}
        >
          {floating.isOpen ? t.floating.close : t.floating.open}
        </button>
      )}
      <button type="button" className="button" disabled={!isWriter || (status === 'loading' && !shoe)} onClick={open}>
        {t.board.newShoe.open}
      </button>
      {features.capture && !canCapture && <p className="muted">{t.auto.unsupported}</p>}
      {askedId && shoe && <NewShoeDialog shoe={shoe} onConfirm={() => void start()} onClose={() => setAskedId(null)} />}
    </div>
  )
}
