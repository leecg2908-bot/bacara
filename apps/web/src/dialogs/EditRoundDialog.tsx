import { useId, useLayoutEffect, useRef, useState } from 'react'
import { MAX_ROUNDS, readHand } from '@scoreboard/core'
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
  if (inserting) return <InsertRound number={index + 1} beforeId={round.id} onClose={onClose} />
  return <EditRound rounds={rounds} index={index} round={round} onSelect={onSelect} onInsert={() => setInserting(true)} onClose={onClose} />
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
  const { id, winner, bankerPair, playerPair } = round
  // 판을 옮길 때 대화상자를 새로 그리면 초점이 닫기 버튼으로 간다. 대신 어느 판을 고치던 값인지 함께 둔다.
  const [edited, setEdited] = useState<{ id: string; value: RoundInput } | null>(null)
  const draft = edited?.id === id ? edited.value : { winner, bankerPair, playerPair }
  const changed = draft.winner !== winner || draft.bankerPair !== bankerPair || draft.playerPair !== playerPair
  const [previous, next] = [rounds[index - 1], rounds[index + 1]]
  const move = useRef<HTMLDivElement>(null)
  // 초점이 누른 버튼에 그대로 있어 낭독기는 제목이 바뀐 것을 모른다. 처음 열 때는 제목이 읽히므로 옮긴 뒤에만 말한다.
  const [hasMoved, setMoved] = useState(false)
  const goTo = (target: Round | undefined) => {
    if (!target) return
    setMoved(true)
    onSelect(target.id)
  }
  // 끝까지 옮기면 누르던 버튼이 꺼져 초점을 잃는다.
  useLayoutEffect(() => {
    const focused = move.current?.querySelector<HTMLElement>(':disabled:focus')
    if (focused) move.current?.querySelector<HTMLElement>(':enabled')?.focus()
  }, [id])

  const save = () => {
    if (!recorder.dispatch({ type: 'edit', roundId: id, patch: draft })) onClose()
  }
  const remove = () => {
    if (recorder.dispatch({ type: 'remove', roundId: id })) return
    onClose()
    // 누른 칸이 사라져 초점을 돌려줄 곳이 없다.
    requestAnimationFrame(() => document.getElementById('content')?.focus())
  }
  return (
    <Dialog title={format(t.board.edit.title, { number: index + 1 })} onClose={onClose}>
      <div className={rounds.some(({ cards }) => cards) ? 'round-move round-move-steady' : 'round-move'} ref={move}>
        <button type="button" className="button" disabled={changed || !previous} onClick={() => goTo(previous)}>
          {t.board.edit.previous}
        </button>
        <button type="button" className="button" disabled={changed || !next} onClick={() => goTo(next)}>
          {t.board.edit.next}
        </button>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {hasMoved && format(t.common.road_board.round, { number: index + 1, winner: t.common.winner[winner] })}
      </p>
      {changed && <p className="muted">{t.board.edit.unsaved}</p>}
      <RoundFields value={draft} onChange={(patch) => setEdited({ id, value: { ...draft, ...patch } })} />
      {round.cards && <RoundCards cards={round.cards} />}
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

/** 보여 주기만 한다. 가져온 파일의 카드는 장수와 값만 검사하므로 규칙에 맞지 않을 수 있다. */
function RoundCards({ cards }: { cards: readonly number[] }) {
  const { t, format } = useI18n()
  const id = useId()
  const words = t.board.edit.cards
  const hand = readHand(cards)
  const list = (values: readonly number[]) => (
    <ol className="round-cards-list">
      {values.map((value, index) => (
        <li key={index}>{value === 0 ? words.ten : value === 1 ? words.ace : value}</li>
      ))}
    </ol>
  )
  return (
    <section className="round-cards" aria-labelledby={id}>
      <h3 id={id}>{words.title}</h3>
      {hand ? (
        <dl>
          <div>
            <dt>{t.common.winner.player}</dt>
            <dd>{format(words.total, { total: hand.playerTotal })}</dd>
            <dd>{list(hand.playerCards)}</dd>
          </div>
          <div>
            <dt>{t.common.winner.banker}</dt>
            <dd>{format(words.total, { total: hand.bankerTotal })}</dd>
            <dd>{list(hand.bankerCards)}</dd>
          </div>
        </dl>
      ) : (
        <>
          <p>{words.invalid}</p>
          {list(cards)}
        </>
      )}
    </section>
  )
}

function InsertRound({ number, beforeId, onClose }: { number: number; beforeId: string; onClose: () => void }) {
  const { t, format } = useI18n()
  const { recorder } = useServices()
  const { isWriter } = useDevice()
  const [draft, setDraft] = useState<Omit<RoundInput, 'winner'> & { winner: Winner | null }>({ winner: null, bankerPair: false, playerPair: false })
  const [isFull, setFull] = useState(false)
  const add = () => {
    const { winner } = draft
    if (!winner) return
    const error = recorder.insertBefore(beforeId, { ...draft, winner })
    if (error) setFull(error.reason === 'round-limit-exceeded')
    else onClose()
  }
  return (
    <Dialog title={format(t.board.edit.insertTitle, { number })} onClose={onClose}>
      <RoundFields value={draft} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      {isFull && (
        <p className="input-error" role="alert">
          {format(t.board.limit, { limit: MAX_ROUNDS })}
        </p>
      )}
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
