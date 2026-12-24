import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { Round, Winner } from '@scoreboard/core'
import { diffRounds } from '@scoreboard/vision'
import { useCapture, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { BeadStrip, differingParts } from '../../components/BeadStrip.tsx'
import { CandidateList } from '../../components/CandidateList.tsx'
import { useCaptureErrorText } from '../../components/useCaptureErrorText.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, returnFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'
import { navigate, useLocation } from '../../router.tsx'
import type { CaptureError, HoldChoice } from '../../state/types.ts'
import { undoReplace } from '../../state/undoReplace.ts'
import './holdPanel.css'

const NO_ROUNDS: readonly Round[] = []
const MAX_PARTS = 4
/** 이보다 길면 줄이 바뀌어 화면과 내 기록의 같은 판이 위아래로 맞지 않는다. */
const PART_LENGTH = 6

interface HoldPanelProps {
  /** 고칠 판의 M-02를 연다. */
  onEdit: (roundId: string) => void
}

const close = () => navigate('/', { replace: true })

/** 확인 요청 (사용자 플로우 6장). 다른 화면이나 떠 있는 창에서도 열 수 있게 주소로 여닫는다. */
export function HoldPanel({ onEdit }: HoldPanelProps) {
  const { search } = useLocation()
  const isAsked = new URLSearchParams(search).get('review') === '1'
  const isHeld = useCapture().state === 'hold'
  // 하나를 골랐거나 저절로 풀려서 확인할 것이 없어지면 여기서 닫힌다.
  useEffect(() => {
    if (isAsked && !isHeld) close()
  }, [isAsked, isHeld])
  return isAsked && isHeld ? <HoldDialog onEdit={onEdit} /> : null
}

function HoldDialog({ onEdit }: HoldPanelProps) {
  const { t } = useI18n()
  const words = t.auto.panel
  const { android, capture, recorder } = useServices()
  const { holdReason, candidates, shouldRealign, isLastTyped } = useCapture()
  const recorded = useRecorder().shoe?.rounds ?? NO_ROUNDS
  const toast = useToast()
  const errorText = useCaptureErrorText()
  const id = useId()
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<CaptureError | null>(null)
  /** 처리하는 동안 보여 줄 기록. 새 슈가 비어 있는 잠깐 사이에 비교한 내용이 바뀌어 보이지 않게 한다. */
  const [frozen, setFrozen] = useState<readonly Round[] | null>(null)
  const isDeciding = useRef(false)
  const isBusy = frozen !== null
  const rounds = frozen ?? recorded
  const [openedShoeId] = useState(() => recorder.getSnapshot().shoe?.id)

  // 창을 연 채 새 슈로 넘어갔으면 '같아졌다'는 말은 틀리고, 새 슈 알림과 되돌리기를 덮는다.
  const tellResumed = useEffectEvent(() => {
    if (recorder.getSnapshot().shoe?.id === openedShoeId) toast.show({ message: words.resumed, auto: true })
  })
  useEffect(
    () =>
      capture.subscribe(() => {
        if (capture.getSnapshot().state === 'tracking' && !isDeciding.current) tellResumed()
      }),
    [capture],
  )
  // 확인할 것이 없어져 닫히면 이 창을 연 버튼도 함께 사라진다.
  useEffect(() => () => void requestAnimationFrame(keepFocus), [])

  // 화면을 읽을 때마다 새 배열이 오고 순서도 바뀌므로 위치가 아니라 내용으로 기억한다.
  const index = candidates.length === 1 ? 0 : candidates.findIndex((winners) => winners.join() === picked)
  const chosen = candidates[index]

  const decide = async (choice: HoldChoice): Promise<boolean> => {
    const pressed = document.activeElement
    isDeciding.current = true
    setFrozen(rounds)
    setError(null)
    const failure = await capture.resolveHold(choice)
    isDeciding.current = false
    setFrozen(null)
    setError(failure)
    if (failure) returnFocus(pressed)
    return failure === null
  }

  const takeScreen = async (winners: readonly Winner[]) => {
    const before = recorder.getSnapshot().shoe?.rounds ?? []
    if (!(await decide({ type: 'use-screen', winners }))) return
    toast.show({ message: words.fixed, onUndo: undoReplace(recorder, before), kind: 'replace' })
  }
  const keepMine = async () => {
    if (await decide({ type: 'keep-mine' })) toast.show({ message: words.kept })
  }
  const editMine = () => {
    // 고르기 전이면 기록과 가장 비슷한 후보와 비교한다.
    const [first] = differences(chosen ?? candidates[0], rounds)
    const round = rounds[first?.index ?? rounds.length] ?? rounds.at(-1)
    if (!round) return
    close()
    onEdit(round.id)
  }
  const realign = (
    <button
      type="button"
      className="button"
      disabled={isBusy}
      onClick={() => {
        capture.adjustRegion()
        navigate('/capture')
      }}
    >
      {words.realign}
    </button>
  )

  if (holdReason === 'low-confidence') {
    return (
      <Dialog title={t.auto.status.hold} onClose={close}>
        <p>{t.auto.hold[holdReason]}</p>
        <p className="muted">{(android ? t.android : words).unreadable}</p>
        <div className="dialog-actions">{realign}</div>
      </Dialog>
    )
  }

  const mustChoose = candidates.length > 1 && !chosen
  // 빈 화면에는 베낄 판이 없다.
  const canCopy = candidates.some((winners) => winners.length > 0)
  // 빈 화면을 놓치고 새 슈의 첫 판들을 보면 화면의 판이 내 기록보다 적다.
  const isBehind = candidates.some((winners) => winners.length < rounds.length)
  const mayBeNewShoe = rounds.length > 0 && (holdReason === 'gap-too-large' || isBehind)
  return (
    <Dialog title={t.auto.status.hold} onClose={isBusy ? undefined : close}>
      {holdReason && <p>{t.auto.hold[holdReason]}</p>}
      {shouldRealign && (
        <div className="hold-realign">
          <p>{words.realignHint}</p>
          {realign}
        </div>
      )}
      {candidates.length > 1 && (
        <CandidateList candidates={candidates} value={chosen ? index : null} onChange={(next) => setPicked(candidates[next]?.join() ?? null)} />
      )}
      {chosen && <Comparison onScreen={chosen} rounds={rounds} />}
      {error && (
        <p className="hold-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {mayBeNewShoe && (
        <p id={`${id}-new-shoe`} className="muted">
          {words.newShoeHint}
          {isLastTyped && ` ${words.lastTypedHint}`}
        </p>
      )}
      {rounds.length > 0 && (
        <div className="dialog-actions dialog-secondary">
          <button type="button" className="button" disabled={isBusy} onClick={editMine}>
            {words.edit}
          </button>
          <button
            type="button"
            className="button"
            disabled={isBusy}
            aria-describedby={mayBeNewShoe ? `${id}-new-shoe` : undefined}
            onClick={() => void decide({ type: 'new-shoe', winners: chosen ?? [] })}
          >
            {words.newShoe}
          </button>
        </div>
      )}
      {mustChoose && (
        <p id={`${id}-choose`} className="muted">
          {t.auto.candidates.chooseFirst}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" disabled={isBusy} onClick={() => void keepMine()}>
          {words.keepMine}
        </button>
        {canCopy && (
          <button
            type="button"
            className="button button-primary"
            disabled={isBusy || !chosen}
            aria-describedby={mustChoose ? `${id}-choose` : undefined}
            onClick={() => chosen && void takeScreen(chosen)}
          >
            {words.useScreen}
          </button>
        )}
      </div>
    </Dialog>
  )
}

const differences = (onScreen: readonly Winner[] | undefined, rounds: readonly Round[]) =>
  onScreen ? diffRounds(onScreen.map((winner) => ({ winner, playerPair: false, bankerPair: false })), rounds) : []

/** 다른 판과 앞뒤 한 판만 화면과 내 기록을 위아래로 놓고 비교한다. */
function Comparison({ onScreen, rounds }: { onScreen: readonly Winner[]; rounds: readonly Round[] }) {
  const { t, format } = useI18n()
  const words = t.auto.panel
  const mine = rounds.map((round) => round.winner)
  const sequences = [onScreen, mine]
  const parts = differingParts(sequences).flatMap(({ indexes }) =>
    Array.from({ length: Math.ceil(indexes.length / PART_LENGTH) }, (_, row) => ({ indexes: indexes.slice(row * PART_LENGTH, (row + 1) * PART_LENGTH) })),
  )
  const shown = parts.slice(0, MAX_PARTS)
  const last = shown.at(-1)?.indexes.at(-1) ?? 0
  const diff = differences(onScreen, rounds)
  const visible = diff.filter(({ index }) => index <= last)
  const nameOf = (round: { winner: Winner } | null) => (round ? t.common.winner[round.winner] : words.none)

  return (
    <div className="hold-comparison">
      <h3>{format(words.different, { count: diff.length })}</h3>
      {/* 화면 낭독기에는 아래 목록이 다른 판만 짧게 읽어 준다. */}
      <div className="hold-parts" aria-hidden="true">
        {shown.map((part) => (
          <div key={part.indexes[0]} className="hold-part">
            <span className="hold-range">{format(t.auto.candidates.range, { from: (part.indexes[0] ?? 0) + 1, to: (part.indexes.at(-1) ?? 0) + 1 })}</span>
            <span>{words.onScreen}</span>
            <BeadStrip sequences={sequences} winners={onScreen} part={part} />
            <span>{words.mine}</span>
            <BeadStrip sequences={sequences} winners={mine} part={part} />
          </div>
        ))}
      </div>
      <ul className="visually-hidden">
        {visible.map(({ index, onScreen: seen, inLedger }) => (
          <li key={index}>{format(words.item, { number: index + 1, screen: nameOf(seen), mine: nameOf(inLedger) })}</li>
        ))}
      </ul>
      {diff.length > visible.length && <p className="muted">{format(words.more, { count: diff.length - visible.length })}</p>}
    </div>
  )
}
