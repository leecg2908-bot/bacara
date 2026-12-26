// 다음 판 확률 계산 패널 (설계 docs/planning/09-prediction-design.md). 실험 기능이라 features.prediction이 켜진 빌드에서만 그린다.
// 기록된 카드로 남은 슈 구성을 추적해 정확히 계산한다. 영상 읽기는 카드를 기록하는 입력 수단이다.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { predictNextProbabilities, readHand } from '@scoreboard/core'
import type { HandRecognition, Probability, Round } from '@scoreboard/core'
import { useAccount, useDevice, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, returnFocus } from '../../layout/keepFocus.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { CLIP_MIME_TYPES, clipMimeType, MAX_CLIP_BYTES, readClip } from './decisionClient.ts'
import { RecordingImport } from './RecordingImport.tsx'
import './predictionPanel.css'

type FailReason = 'rejected' | 'unavailable' | 'notConfigured' | 'tooLarge' | 'unsupported' | 'recordFailed'
type ClipState =
  | { state: 'idle' }
  | { state: 'reading'; shoeId: string | null }
  | { state: 'ask'; shoeId: string | null; recognition: HandRecognition }
  | { state: 'recorded' }
  | { state: 'failed'; reason: FailReason }

const OUTCOMES = ['banker', 'player', 'tie'] as const
const CLIP_ACCEPT = ['.mp4', '.webm', ...CLIP_MIME_TYPES].join(',')

export function PredictionPanel({ rounds }: { rounds: readonly Round[] }) {
  const { t, format, locale } = useI18n()
  const account = useAccount()
  const { isWriter } = useDevice()
  const { shoe } = useRecorder()
  const { recorder, account: accountService, android } = useServices()
  const id = useId()
  const disclosureId = useId()
  const pickButton = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const prediction = useMemo(() => predictNextProbabilities(rounds), [rounds])
  const [clip, setClip] = useState<ClipState>({ state: 'idle' })
  const currentShoeId = shoe?.id ?? null

  // 다른 슈로 넘어갔으면 이전 슈에서 읽던 요청과 확인 창을 닫아 새 슈에 섞이지 않게 한다.
  if ((clip.state === 'reading' || clip.state === 'ask') && clip.shoeId !== null && clip.shoeId !== currentShoeId) {
    setClip({ state: 'idle' })
  }

  const lastShoeId = useRef(currentShoeId)
  useEffect(() => {
    if (lastShoeId.current !== null && lastShoeId.current !== currentShoeId) abort.current?.abort()
    lastShoeId.current = currentShoeId
  }, [currentShoeId])

  useEffect(() => () => abort.current?.abort(), [])

  const percent = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale],
  )

  const record = (recognition: HandRecognition, source: Round['source']) => {
    const pressed = document.activeElement
    const error = recorder.record(
      { winner: recognition.winner, playerPair: recognition.playerPair, bankerPair: recognition.bankerPair, cards: recognition.cards },
      source,
    )
    if (error === null) {
      setClip({ state: 'recorded' })
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) pickButton.current?.focus()
        keepFocus()
      })
    } else {
      setClip({ state: 'failed', reason: 'recordFailed' })
      returnFocus(pressed)
    }
  }

  const cancelConfirm = () => {
    setClip({ state: 'idle' })
    requestAnimationFrame(() => {
      pickButton.current?.focus()
      keepFocus()
    })
  }

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !isWriter) return
    const mimeType = clipMimeType(file)
    if (!mimeType) return setClip({ state: 'failed', reason: 'unsupported' })
    if (file.size > MAX_CLIP_BYTES) return setClip({ state: 'failed', reason: 'tooLarge' })

    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const startedShoeId = recorder.getSnapshot().shoe?.id ?? null
    setClip({ state: 'reading', shoeId: startedShoeId })
    try {
      const { recognition, verdict } = await readClip(file, mimeType, {
        signal: controller.signal,
        fetcher: android?.apiFetch,
      })
      if (controller.signal.aborted) return
      const nowShoeId = recorder.getSnapshot().shoe?.id ?? null
      if (startedShoeId !== null && nowShoeId !== startedShoeId) {
        setClip({ state: 'idle' })
        return
      }
      // 빈 슈에서 읽는 사이 사람이 먼저 판을 넣었으면 자동 기록하지 않고 확인을 거친다.
      const effectiveVerdict = startedShoeId === null && nowShoeId !== null && verdict === 'accept' ? 'ask' : verdict
      if (effectiveVerdict === 'accept') record(recognition, 'auto')
      else if (effectiveVerdict === 'ask') setClip({ state: 'ask', shoeId: nowShoeId, recognition })
      else setClip({ state: 'failed', reason: 'rejected' })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.status === 401) void accountService.refresh()
      setClip({ state: 'failed', reason: error instanceof ApiError && error.code === 'NOT_CONFIGURED' ? 'notConfigured' : 'unavailable' })
    } finally {
      if (abort.current === controller) abort.current = null
    }
  }

  const rows = (probabilities: Probability) => (
    <dl>
      {OUTCOMES.map((outcome) => (
        <div key={outcome}>
          <dt>{t.common.winner[outcome]}</dt>
          <dd>{percent.format(probabilities[outcome])}</dd>
        </div>
      ))}
    </dl>
  )

  const confirm = clip.state === 'ask' ? clip.recognition : undefined
  const hand = confirm ? readHand(confirm.cards) : null

  return (
    <section className="panel prediction" aria-labelledby={id}>
      <h2 id={id}>{t.prediction.title}</h2>
      {/* 낭독기가 경고가 생긴 때에만 읽도록 영역은 늘 두고, 판마다 바뀌는 값은 넣지 않는다. */}
      <div className="prediction-warning" role="status">
        {prediction.basis === 'overdrawn' && (
          <div className="alert alert-warn">
            <div>
              <strong>{t.prediction.overdrawn.title}</strong>
              <p>{t.prediction.overdrawn.body}</p>
            </div>
          </div>
        )}
      </div>
      {rows(prediction.probabilities)}
      <p className="muted">
        {prediction.basis === 'exact'
          ? format(t.prediction.basis.exact, { cards: prediction.observedCards, rounds: prediction.observedRounds, remaining: prediction.remainingCards })
          : prediction.basis === 'tooFewLeft'
            ? format(t.prediction.basis.tooFewLeft, { remaining: prediction.remainingCards })
            : t.prediction.basis[prediction.basis]}
      </p>
      <p className="muted">{t.prediction.range}</p>
      {account.status === 'signed-in' ? (
        <>
          <input
            ref={fileInput}
            type="file"
            accept={android ? undefined : CLIP_ACCEPT}
            hidden
            data-testid="clip-input"
            onChange={onPick}
          />
          <p className="muted" id={disclosureId}>{t.prediction.clip.disclosure}</p>
          <div className="prediction-actions">
            <button
              ref={pickButton}
              type="button"
              className="button"
              aria-describedby={disclosureId}
              disabled={clip.state === 'reading' || !isWriter}
              onClick={() => fileInput.current?.click()}
            >
              {clip.state === 'reading' ? t.prediction.clip.reading : t.prediction.clip.pick}
            </button>
          </div>
          {confirm && (
            <div className="prediction-confirm" role="group" aria-label={t.prediction.clip.confirmTitle}>
              <p>{t.prediction.clip.confirmTitle}</p>
              <p>
                {format(t.prediction.clip.summary, {
                  player: hand?.playerCards.join('+') ?? '',
                  banker: hand?.bankerCards.join('+') ?? '',
                  winner: t.common.winner[confirm.winner],
                  confidence: percent.format(confirm.minConfidence),
                })}
              </p>
              {!confirm.consistent && <p className="muted">{t.prediction.clip.mismatch}</p>}
              <div className="prediction-actions">
                <button type="button" className="button button-primary" disabled={!isWriter} onClick={() => record(confirm, 'confirmed')}>
                  {t.prediction.clip.confirm}
                </button>
                <button type="button" className="button" onClick={cancelConfirm}>
                  {t.prediction.clip.cancel}
                </button>
              </div>
            </div>
          )}
          {clip.state === 'recorded' && <p className="muted" role="status">{t.prediction.clip.recorded}</p>}
          {clip.state === 'failed' && <p className="prediction-error" role="alert">{t.prediction.clip[clip.reason]}</p>}
          <RecordingImport />
        </>
      ) : (
        <p className="muted">{t.prediction.clip.needLogin}</p>
      )}
      <p className="muted prediction-notice">{t.prediction.notice}</p>
    </section>
  )
}
