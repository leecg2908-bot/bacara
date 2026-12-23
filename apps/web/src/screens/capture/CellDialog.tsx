import { useId, useState } from 'react'
import type { MainWinner } from '@scoreboard/core'
import type { BoardCell } from '@scoreboard/vision'
import { useServices } from '../../app/ServicesContext.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'

interface CellDialogProps {
  /** 0부터 센다. */
  col: number
  row: number
  /** 읽은 값. 빈칸이면 없다. */
  cell: BoardCell | undefined
  onClose: () => void
}

/** null은 빈칸이다. */
const RESULTS: ReadonlyArray<MainWinner | null> = ['banker', 'player', null]

/** 잘못 읽은 칸을 고친다. 값이 맞으면 그대로 저장해 확인한 것으로 남길 수 있다. */
export function CellDialog({ col, row, cell, onClose }: CellDialogProps) {
  const { t, format } = useI18n()
  const words = t.capture.check
  const { capture } = useServices()
  const name = useId()
  // 여는 순간의 값에서 시작한다. 화면이 계속 다시 읽혀도 고치는 중인 값은 바뀌지 않는다.
  const [draft, setDraft] = useState({
    winner: cell && cell.winner !== 'tie' ? cell.winner : null,
    tieMark: cell?.tieMark ?? false,
    bankerPair: cell?.bankerPair ?? false,
    playerPair: cell?.playerPair ?? false,
  })
  const isEmpty = draft.winner === null
  const marks = [
    ['tieMark', words.tieMark],
    ['bankerPair', t.common.pair.banker],
    ['playerPair', t.common.pair.player],
  ] as const

  const save = () => {
    // 고르는 동안에는 표시를 남겨 두어 빈칸을 잘못 눌러도 되돌아온다.
    const kept = isEmpty ? { tieMark: false, bankerPair: false, playerPair: false } : {}
    capture.correctCell({ col, row, ...draft, ...kept })
    onClose()
  }

  return (
    <Dialog title={format(words.fixTitle, { col: col + 1, row: row + 1 })} onClose={onClose}>
      <fieldset className="choices">
        <legend>{words.fixResult}</legend>
        {RESULTS.map((winner) => (
          <label key={winner ?? 'empty'}>
            <input type="radio" name={name} checked={draft.winner === winner} onChange={() => setDraft({ ...draft, winner })} />
            {winner ? t.common.winner[winner] : words.emptyCell}
          </label>
        ))}
      </fieldset>
      <fieldset className="choices cell-marks">
        <legend>{words.fixMarks}</legend>
        {marks.map(([mark, label]) => (
          <label key={mark}>
            <input type="checkbox" disabled={isEmpty} checked={!isEmpty && draft[mark]} onChange={(event) => setDraft({ ...draft, [mark]: event.target.checked })} />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-primary" onClick={save}>
          {words.save}
        </button>
      </div>
    </Dialog>
  )
}
