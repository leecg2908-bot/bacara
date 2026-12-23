import { useState } from 'react'
import type { Round, Winner } from '@scoreboard/core'
import { useDevice, useServices } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { RoundInput } from '../state/types.ts'
import { Dialog } from './Dialog.tsx'

const WINNERS: readonly Winner[] = ['player', 'tie', 'banker']

interface EditRoundDialogProps {
  rounds: readonly Round[]
  roundId: string
  onSelect: (roundId: string) => void
  onClose: () => void
}

/** M-02. 모든 변경은 기록판의 되돌리기로 취소할 수 있다. */
export function EditRoundDialog({ rounds, roundId, onSelect, onClose }: EditRoundDialogProps) {
  const index = rounds.findIndex((round) => round.id === roundId)
  const round = rounds[index]
  const [inserting, setInserting] = useState(false)
  // 다른 탭에서 지운 판이면 보여 줄 것이 없다.
  if (!round) return null
  // key로 판이 바뀔 때 고치던 값을 새로 시작한다.
  if (inserting) return <InsertRound key="insert" number={index + 1} beforeId={round.id} onClose={onClose} />
  return <EditRound key={round.id} rounds={rounds} index={index} round={round} onSelect={onSelect} onInsert={() => setInserting(true)} onClose={onClose} />
}

interface EditRoundProps {
  rounds: readonly Round[]
  index: number
  round: Round
  onSelect: (roundId: string) => void
  onInsert: () => void
  onClose: () => void
}

function EditRound({ rounds, index, round, onSelect, onInsert, onClose }: EditRoundProps) {
  const { t, format } = useI18n()
  const { recorder } = useServices()
  const { isWriter } = useDevice()
  const { winner, bankerPair, playerPair } = round
  const [draft, setDraft] = useState<RoundInput>({ winner, bankerPair, playerPair })
  const changed = draft.winner !== winner || draft.bankerPair !== bankerPair || draft.playerPair !== playerPair
  const [previous, next] = [rounds[index - 1], rounds[index + 1]]

  const save = () => {
    if (!recorder.dispatch({ type: 'edit', roundId: round.id, patch: draft })) onClose()
  }
  const remove = () => {
    if (recorder.dispatch({ type: 'remove', roundId: round.id })) return
    onClose()
    // 누른 칸이 사라져 초점을 돌려줄 곳이 없다.
    requestAnimationFrame(() => document.getElementById('content')?.focus())
  }
  return (
    <Dialog title={format(t.board.edit.title, { number: index + 1 })} onClose={onClose}>
      <div className="round-move">
        <button type="button" className="button" disabled={changed || !previous} onClick={() => previous && onSelect(previous.id)}>
          {t.board.edit.previous}
        </button>
        <button type="button" className="button" disabled={changed || !next} onClick={() => next && onSelect(next.id)}>
          {t.board.edit.next}
        </button>
      </div>
      {changed && <p className="muted">{t.board.edit.unsaved}</p>}
      <RoundFields value={draft} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      <p className="muted">{format(t.board.edit.source, { source: t.board.edit[round.source] })}</p>
      <div className="dialog-actions dialog-secondary">
        <button type="button" className="button button-danger" disabled={!isWriter} onClick={remove}>
          {t.board.edit.remove}
        </button>
        <button type="button" className="button" disabled={!isWriter} onClick={onInsert}>
          {t.board.edit.insert}
        </button>
      </div>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-primary" disabled={!isWriter || !changed} onClick={save}>
          {t.board.edit.save}
        </button>
      </div>
    </Dialog>
  )
}

function InsertRound({ number, beforeId, onClose }: { number: number; beforeId: string; onClose: () => void }) {
  const { t, format } = useI18n()
  const { recorder } = useServices()
  const { isWriter } = useDevice()
  const [draft, setDraft] = useState<Omit<RoundInput, 'winner'> & { winner: Winner | null }>({ winner: null, bankerPair: false, playerPair: false })
  const add = () => {
    const { winner } = draft
    if (winner && !recorder.insertBefore(beforeId, { ...draft, winner })) onClose()
  }
  return (
    <Dialog title={format(t.board.edit.insertTitle, { number })} onClose={onClose}>
      <RoundFields value={draft} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-primary" disabled={!isWriter || !draft.winner} onClick={add}>
          {t.board.edit.insertConfirm}
        </button>
      </div>
    </Dialog>
  )
}

interface RoundFieldsProps {
  value: Omit<RoundInput, 'winner'> & { winner: Winner | null }
  onChange: (patch: Partial<RoundInput>) => void
}

function RoundFields({ value, onChange }: RoundFieldsProps) {
  const { t } = useI18n()
  return (
    <>
      <fieldset className="choices">
        <legend>{t.board.edit.result}</legend>
        {WINNERS.map((winner) => (
          <label key={winner} className={`choice-${winner}`}>
            <input type="radio" name="round-winner" checked={value.winner === winner} onChange={() => onChange({ winner })} />
            {t.common.winner[winner]}
          </label>
        ))}
      </fieldset>
      <fieldset className="choices">
        <legend>{t.board.edit.pairs}</legend>
        <label>
          <input type="checkbox" checked={value.bankerPair} onChange={(event) => onChange({ bankerPair: event.target.checked })} />
          {t.common.pair.banker}
        </label>
        <label>
          <input type="checkbox" checked={value.playerPair} onChange={(event) => onChange({ playerPair: event.target.checked })} />
          {t.common.pair.player}
        </label>
      </fieldset>
    </>
  )
}
