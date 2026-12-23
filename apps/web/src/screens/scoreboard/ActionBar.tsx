import { useState } from 'react'
import { useDevice, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { NewShoeDialog } from '../../dialogs/NewShoeDialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'

// 자동 인식 시작과 떠 있는 창 열기는 P3에서 features.ts를 켤 때 추가한다.
export function ActionBar() {
  const { t } = useI18n()
  const { recorder } = useServices()
  const { shoe, status } = useRecorder()
  const { isWriter } = useDevice()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)

  const start = async () => {
    setConfirming(false)
    const previousId = shoe?.id
    const { undo } = await recorder.startNewShoe()
    // 저장하지 못하면 슈가 바뀌지 않는다. 이유는 저장 실패 알림이 말한다.
    if (recorder.getSnapshot().shoe?.id === previousId) return
    toast.show({ message: t.board.newShoe.started, onUndo: () => void undo() })
  }
  const open = () => {
    if (shoe?.rounds.length) setConfirming(true)
    else toast.show({ message: t.board.newShoe.alreadyEmpty })
  }
  return (
    <div className="action-bar">
      <button type="button" className="button" disabled={!isWriter || status === 'loading'} onClick={open}>
        {t.board.newShoe.open}
      </button>
      {confirming && shoe && <NewShoeDialog shoe={shoe} onConfirm={() => void start()} onClose={() => setConfirming(false)} />}
    </div>
  )
}
