import { useId, useState } from 'react'
import type { MainWinner, Round } from '@scoreboard/core'
import { completeTies, continuesLedger } from '@scoreboard/vision'
import { useCapture, useDevice, useReadable, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { isTooSmall } from '../../capture/regions.ts'
import { CandidateList } from '../../components/CandidateList.tsx'
import { TiePicker } from '../../components/TiePicker.tsx'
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
  const { capture, profiles } = useServices()
  const { isWriter } = useDevice()
  const { status, shoe } = useRecorder()
  const { board, candidates, tiePlan, region, sourceSize, profileId, ...read } = useCapture()
  const profile = useReadable(profiles).find((one) => one.id === profileId)
  const errorText = useCaptureErrorText()
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState<CaptureError | null>(null)
  const id = useId()

  // 0.5초마다 새 배열이 오므로 내용으로 비교한다. 내용이 바뀌면 고른 순서가 맞는지 알 수 없어 다시 고르게 한다.
  const content = JSON.stringify(candidates)
  const [choice, setChoice] = useState<{ content: string; index: number | null }>({ content, index: null })
  if (choice.content !== content) setChoice({ content, index: null })

  // 정하는 사이에 새 판이 나와도 이미 정한 자리는 남긴다. 다른 슈로 바뀌었으면 처음부터 정한다.
  const [placed, setPlaced] = useState<{ rounds: readonly MainWinner[]; ties: ReadonlyMap<number, number> }>({ rounds: [], ties: new Map() })
  const kept = tiePlan && placed.rounds.every((winner, index) => winner === tiePlan.rounds[index]) ? placed.ties : new Map<number, number>()
  const chosen = tiePlan?.spots.map(({ after, known }) => Math.max(known, kept.get(after) ?? 0))
  // 잘못 읽은 화면에서 정한 수라 집계보다 많으면 버린다.
  const isTooMany = tiePlan && chosen && chosen.reduce((sum, count) => sum + count, 0) > tiePlan.total
  const ties = isTooMany ? tiePlan.spots.map(({ known }) => known) : chosen
  const completed = tiePlan && ties && completeTies(tiePlan, ties)
  // 연속 타이만 묻고 있으면 창을 키워도 자리가 줄지 않는다.
  const isSmall = tiePlan?.spots.some((spot) => spot.isFaint) && region && sourceSize && profile && isTooSmall(region, sourceSize, profile)

  const before = shoe?.rounds ?? []
  const mine = before.length
  const own = before.map((round) => round.winner)
  const problem = tiePlan ? undefined : read.problem
  // 타이의 자리를 다 정하기 전에도 뱅커와 플레이어의 순서가 다르면 다른 화면이다.
  const isJoined = tiePlan && (completed ? continuesLedger(completed, own) : continuesLedger(tiePlan.rounds, own.filter((winner) => winner !== 'tie')))
  const relation = tiePlan ? (isJoined ? 'continues' : 'differs') : read.relation
  const isRead = relation !== undefined && !problem
  const mustChoose = tiePlan ? !completed : candidates.length > 1 && choice.index === null
  const winners = mustChoose ? undefined : (completed ?? candidates[choice.index ?? 0])
  const count = tiePlan ? tiePlan.rounds.length + tiePlan.total : ((winners ?? candidates[0])?.length ?? 0)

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
          {tiePlan && ties && (
            <TiePicker plan={tiePlan} ties={ties} isSmall={isSmall} onChange={(index, next) => setPlaced({ rounds: tiePlan.rounds, ties: new Map([...kept, [tiePlan.spots[index]?.after ?? 0, next]]) })} />
          )}
          <p>{relation === 'differs' ? format(words.differs, { mine }) : effect()}</p>
          {mustChoose && (
            <p id={`${id}-choose`} className="muted">
              {tiePlan ? t.capture.ties.placeFirst : t.auto.candidates.chooseFirst}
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
