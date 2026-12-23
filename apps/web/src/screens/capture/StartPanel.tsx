import { useId, useState } from 'react'
import type { Round } from '@scoreboard/core'
import { useCapture, useDevice, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { CandidateList } from '../../components/CandidateList.tsx'
import { useCaptureErrorText } from '../../components/useCaptureErrorText.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { returnFocus } from '../../layout/keepFocus.ts'
import type { CaptureError, StartMode } from '../../state/types.ts'
import { CountsText } from './PlacePanel.tsx'

interface StartPanelProps {
  /** before는 시작하기 전에 지금 슈에 있던 판 */
  onStarted: (mode: StartMode, before: Round[]) => void
}

/** 읽은 판을 기록에 옮기고 자동 기록을 시작한다. 버튼을 누르기 전에는 기록을 바꾸지 않는다. */
export function StartPanel({ onStarted }: StartPanelProps) {
  const { t, format } = useI18n()
  const words = t.capture.start
  const { capture } = useServices()
  const { isWriter } = useDevice()
  const { status, shoe } = useRecorder()
  const { board, candidates, problem, relation } = useCapture()
  const errorText = useCaptureErrorText()
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState<CaptureError | null>(null)
  const id = useId()

  // 0.5초마다 새 배열이 오므로 내용으로 비교한다. 내용이 바뀌면 고른 순서가 맞는지 알 수 없어 다시 고르게 한다.
  const content = JSON.stringify(candidates)
  const [choice, setChoice] = useState<{ content: string; index: number | null }>({ content, index: null })
  if (choice.content !== content) setChoice({ content, index: null })

  const isRead = relation !== undefined && !problem
  const mustChoose = candidates.length > 1 && choice.index === null
  const winners = mustChoose ? undefined : candidates[choice.index ?? 0]
  const count = (winners ?? candidates[0])?.length ?? 0
  const before = shoe?.rounds ?? []
  const mine = before.length

  const start = async (mode: StartMode) => {
    if (!winners) return
    const pressed = document.activeElement
    setBusy(true)
    setError(null)
    const failure = await capture.confirmBoard(winners, mode)
    setBusy(false)
    if (failure) {
      setError(failure)
      returnFocus(pressed)
    } else onStarted(mode, before)
  }
  const buttonProps = (mode: StartMode, hint?: string) => ({
    type: 'button' as const,
    disabled: isBusy || !isWriter || status === 'loading' || !winners,
    'aria-describedby': [mustChoose && `${id}-choose`, hint].filter(Boolean).join(' ') || undefined,
    onClick: () => void start(mode),
  })
  const effect = () => {
    if (mine === 0) return words.empty
    if (count > mine) return format(words.adds, { mine, added: count - mine })
    return count === mine ? words.same : format(words.behind, { count: mine - count })
  }

  return (
    <section className="panel capture-section" aria-labelledby={id}>
      <h2 id={id}>{t.capture.check.title}</h2>
      <p>{t.capture.check.body}</p>
      <div className="capture-reading" aria-live="polite">
        {problem ? (
          <p className="alert alert-warn">{t.capture.problem[problem]}</p>
        ) : relation ? (
          <>
            <h3>{format(words.read, { count })}</h3>
            {board?.counts && (
              <p>
                <CountsText counts={board.counts} />
              </p>
            )}
          </>
        ) : (
          <p className="muted">{t.common.loading}</p>
        )}
      </div>
      {isRead && (
        <>
          {candidates.length > 1 && <CandidateList candidates={candidates} value={choice.index} onChange={(index) => setChoice({ content, index })} />}
          <p>{relation === 'differs' ? format(words.differs, { mine }) : effect()}</p>
          {mustChoose && (
            <p id={`${id}-choose`} className="muted">
              {t.auto.candidates.chooseFirst}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="alert alert-danger" role="alert">
          {errorText(error)}
        </p>
      )}
      {isRead && relation === 'continues' && (
        <div className="capture-actions">
          <button {...buttonProps('continue')} className="button button-primary">
            {words.start}
          </button>
        </div>
      )}
      {isRead && relation === 'differs' && (
        <div className="capture-choices">
          <button {...buttonProps('new-shoe', `${id}-new`)} className="button">
            {words.newShoe}
          </button>
          <p id={`${id}-new`} className="muted">
            {words.newShoeHint}
          </p>
          <button {...buttonProps('replace', `${id}-replace`)} className="button">
            {words.replace}
          </button>
          <p id={`${id}-replace`} className="muted">
            {words.replaceHint}
          </p>
        </div>
      )}
    </section>
  )
}
