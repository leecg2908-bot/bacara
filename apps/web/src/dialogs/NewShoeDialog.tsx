import type { Shoe } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import { Dialog } from './Dialog.tsx'

/** M-03. 0판인 슈에서는 열지 않는다. */
export function NewShoeDialog({ shoe, onConfirm, onClose }: { shoe: Shoe; onConfirm: () => void; onClose: () => void }) {
  const { t, format, shoeName } = useI18n()
  return (
    <Dialog title={t.board.newShoe.title} onClose={onClose}>
      <p>{format(t.board.newShoe.body, { name: shoeName(shoe), count: shoe.rounds.length })}</p>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-primary" onClick={onConfirm}>
          {t.board.newShoe.confirm}
        </button>
      </div>
    </Dialog>
  )
}
