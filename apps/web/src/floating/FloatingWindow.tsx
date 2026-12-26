import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { buildAskRoad, buildShoeStats } from '@scoreboard/core'
import type { Round, Winner } from '@scoreboard/core'
import { useCapture, useDevice, useRecorder, useServices, useSettings } from '../app/ServicesContext.ts'
import { isAskEmpty } from '../components/askRoad.ts'
import { AskRoadRows } from '../components/AskRoadRows.tsx'
import { CaptureStatus } from '../components/CaptureStatus.tsx'
import { ignoreHeldEnter } from '../components/heldEnter.ts'
import { ResultButtons } from '../components/ResultButtons.tsx'
import { BeadShape, PairDots } from '../components/marks.tsx'
import { useRoundInput } from '../components/useRoundInput.ts'
import { useShortcuts } from '../components/useShortcuts.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { useOpenApp } from './FloatingContext.ts'

const NO_ROUNDS: readonly Round[] = []

interface FloatingWindowProps {
  /** 問路 대신 보일 안내 */
  panel?: ReactNode
  /** 단축키를 들을 창. 안드로이드의 떠 있는 창에는 키보드가 없어 넘기지 않는다. */
  view?: Window
}

/** S-08. 기록판과 같은 서비스를 읽으므로 기록판과 항상 같다. */
export function FloatingWindow({ panel, view }: FloatingWindowProps) {
  const { t } = useI18n()
  const { shoe } = useRecorder()
  const rounds = shoe?.rounds ?? NO_ROUNDS
  const ask = useMemo(() => buildAskRoad(rounds), [rounds])
  const newShoe = useNewShoeNote()
  return (
    <div className="floating">
      <main className="floating-body">
        <h1 className="visually-hidden">{t.floating.title}</h1>
        <FloatStatus count={rounds.length} />
        <FloatRecent rounds={rounds} />
        {panel ?? (newShoe && isAskEmpty(ask) ? <p className="float-note">{newShoe}</p> : <AskRoadRows ask={ask} compact />)}
        <FloatInput view={view} />
      </main>
    </div>
  )
}

/** 자동 인식이 새 슈를 시작했다는 말. 이 창만 보고 있으면 앱의 알림은 보이지 않는다. */
function useNewShoeNote(): string | null {
  const { t } = useI18n()
  const { capture, recorder } = useServices()
  const { shoe } = useRecorder()
  const [started, setStarted] = useState<{ shoeId: string | undefined; mayMissRounds: boolean } | null>(null)
  useEffect(() => capture.onNewShoe((_, mayMissRounds) => setStarted({ shoeId: recorder.getSnapshot().shoe?.id, mayMissRounds })), [capture, recorder])
  if (!started || started.shoeId !== shoe?.id) return null
  return started.mayMissRounds ? t.board.newShoe.startedMissing : t.board.newShoe.started
}

function FloatStatus({ count }: { count: number }) {
  const { t, format } = useI18n()
  const { state, isCovered } = useCapture()
  const { saveState, isWriter } = useDevice()
  const openApp = useOpenApp()
  // 기록을 잃을 수 있는 일이 먼저다. 기록판에는 저장 실패와 확인 요청이 함께 보인다.
  const problem = saveState === 'failed' ? 'failed' : isWriter ? null : 'readOnly'
  const isPaused = state === 'tracking' && isCovered
  const needsReview = !problem && state === 'hold'
  // 화면 연결을 벗어나면 맞추던 것이 끝나므로 그 화면으로 돌아간다.
  const isSettingUp = state === 'calibrating' || state === 'syncing'
  const text = problem === 'failed' ? t.common.save.failed : problem ? t.common.writer.title : isPaused ? t.auto.paused : t.auto.status[state]

  // 버튼 안의 글자가 그대로 이름이 된다. 보이는 글자와 이름이 다르면 음성으로 누를 수 없다.
  return (
    <>
      <button
        type="button"
        className="float-status"
        data-tone={needsReview ? 'warn' : problem === 'failed' || state === 'lost' ? 'danger' : undefined}
        onClick={() => openApp(needsReview ? '/?review=1' : isSettingUp ? '/capture' : '/')}
      >
        {problem ? (
          <span className={`capture-status float-${problem}`}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={problem === 'failed' ? 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12ZM8 5v3.4M8 11v.01' : 'M3.5 7.5h9v6h-9ZM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5'} />
            </svg>
            {text}
          </span>
        ) : (
          <CaptureStatus state={state} isPaused={isPaused} />
        )}{' '}
        <span className="float-count">{format(t.board.count, { count })}</span>{' '}
        <span className={needsReview ? 'float-hint' : 'visually-hidden'}>{isSettingUp ? t.auto.resumeSetup : t.floating.openBoard}</span>
        <svg className="float-arrow" viewBox="4 0 8 16" aria-hidden="true">
          <path d="M6 3.5L10.5 8L6 12.5" />
        </svg>
      </button>
      <p className="visually-hidden" role="status">
        {text}
      </p>
    </>
  )
}

function FloatRecent({ rounds }: { rounds: readonly Round[] }) {
  const { t, format } = useI18n()
  const { markStyle } = useSettings()
  const { recentRounds } = useMemo(() => buildShoeStats(rounds), [rounds])
  if (recentRounds.length === 0) return <p className="float-recent">{t.floating.noRounds}</p>

  const spoken = recentRounds.map(({ winner, bankerPair, playerPair }) => {
    const pair = [bankerPair && t.common.pair.banker, playerPair && t.common.pair.player].filter(Boolean).join(', ')
    return pair ? format(t.floating.recentPair, { winner: t.common.winner[winner], pair }) : t.common.winner[winner]
  })
  const latest = recentRounds.at(-1)
  return (
    <span className="float-recent float-beads" role="img" aria-label={format(t.floating.recent, { list: spoken.join(', ') })}>
      {recentRounds.map((round) => (
        <svg key={round.id} className={round === latest ? 'mark-new' : undefined} viewBox="0 0 1 1" aria-hidden="true">
          <BeadShape winner={round.winner} markStyle={markStyle} />
          <PairDots bankerPair={round.bankerPair} playerPair={round.playerPair} />
        </svg>
      ))}
    </span>
  )
}

function FloatInput({ view }: { view: Window | undefined }) {
  const { t } = useI18n()
  const { leftHanded } = useSettings()
  const { disabled, canUndo, undo, notice, ...input } = useRoundInput()
  const record = (winner: Winner) => void input.record({ winner, bankerPair: false, playerPair: false })
  useShortcuts(disabled ? undefined : view, record, undo)

  // 마지막 판을 되돌리면 버튼이 꺼지는데, disabled는 그때 초점을 잃으므로 aria-disabled를 쓴다.
  const undoButton = (
    <button type="button" className="button float-undo" aria-label={t.common.undo} disabled={disabled} aria-disabled={!canUndo} onClick={() => canUndo && undo()}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4" />
      </svg>
    </button>
  )
  return (
    <>
      {/* 더 기록할 수 없을 때만 보인다. */}
      <p className={notice.isError ? 'float-note float-error' : 'visually-hidden'} aria-live="polite">
        <span key={notice.key}>{notice.text}</span>
      </p>
      <div className="float-input" role="group" aria-label={t.board.input.title} onKeyDown={ignoreHeldEnter}>
        {leftHanded && undoButton}
        <ResultButtons disabled={disabled} onRecord={record} />
        {!leftHanded && undoButton}
      </div>
    </>
  )
}
