// 다음 판 확률 계산 패널 (설계 docs/planning/09-prediction-design.md). 실험 기능이라 features.prediction이 켜진 빌드에서만 그린다.
// 기록된 카드로 남은 슈 구성을 추적해 정확히 계산한다. 영상 읽기는 카드를 기록하는 입력 수단이다.
import { useId, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { predictNextProbabilities, readHand } from '@scoreboard/core'
import type { HandRecognition, Probability, Round } from '@scoreboard/core'
import { useAccount, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { CLIP_MIME_TYPES, MAX_CLIP_BYTES, readClip } from './decisionClient.ts'
import { RecordingImport } from './RecordingImport.tsx'
import './predictionPanel.css'

type FailReason = 'rejected' | 'unavailable' | 'notConfigured' | 'tooLarge' | 'unsupported' | 'recordFailed'
type ClipState =
  | { state: 'idle' }
  | { state: 'reading' }
  | { state: 'ask'; recognition: HandRecognition }
  | { state: 'recorded' }
  | { state: 'failed'; reason: FailReason }

const OUTCOMES = ['banker', 'player', 'tie'] as const

export function PredictionPanel({ rounds }: { rounds: readonly Round[] }) {
  const { t, format, locale } = useI18n()
  const account = useAccount()
  const { recorder } = useServices()
  const id = useId()
  const disclosureId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const prediction = useMemo(() => predictNextProbabilities(rounds), [rounds])
  const [clip, setClip] = useState<ClipState>({ state: 'idle' })
  const percent = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale],
  )

  const record = (recognition: HandRecognition, source: Round['source']) => {
    const error = recorder.record(
      { winner: recognition.winner, playerPair: recognition.playerPair, bankerPair: recognition.bankerPair, cards: recognition.cards },
      source,
    )
    setClip(error === null ? { state: 'recorded' } : { state: 'failed', reason: 'recordFailed' })
  }

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!(CLIP_MIME_TYPES as readonly string[]).includes(file.type)) return setClip({ state: 'failed', reason: 'unsupported' })
    if (file.size > MAX_CLIP_BYTES) return setClip({ state: 'failed', reason: 'tooLarge' })
    setClip({ state: 'reading' })
    try {
      const { recognition, verdict } = await readClip(file, file.type)
      if (verdict === 'accept') record(recognition, 'auto')
      else if (verdict === 'ask') setClip({ state: 'ask', recognition })
      else setClip({ state: 'failed', reason: 'rejected' })
    } catch (error) {
      setClip({ state: 'failed', reason: error instanceof ApiError && error.code === 'NOT_CONFIGURED' ? 'notConfigured' : 'unavailable' })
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
      {rows(prediction.probabilities)}
      <p className="muted">
        {prediction.basis === 'exact'
          ? format(t.prediction.basis.exact, { cards: prediction.observedCards, rounds: prediction.observedRounds, remaining: prediction.remainingCards })
          : t.prediction.basis.theoretical}
      </p>
      <p className="muted">{t.prediction.range}</p>
      {account.status === 'signed-in' ? (
        <>
          <input ref={fileInput} type="file" accept={CLIP_MIME_TYPES.join(',')} hidden data-testid="clip-input" onChange={onPick} />
          <p className="muted" id={disclosureId}>{t.prediction.clip.disclosure}</p>
          <button type="button" aria-describedby={disclosureId} disabled={clip.state === 'reading'} onClick={() => fileInput.current?.click()}>
            {clip.state === 'reading' ? t.prediction.clip.reading : t.prediction.clip.pick}
          </button>
          {confirm && (
            <div role="group" aria-label={t.prediction.clip.confirmTitle}>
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
              <button type="button" onClick={() => record(confirm, 'confirmed')}>
                {t.prediction.clip.confirm}
              </button>{' '}
              <button type="button" onClick={() => setClip({ state: 'idle' })}>
                {t.prediction.clip.cancel}
              </button>
            </div>
          )}
          {clip.state === 'recorded' && <p className="muted">{t.prediction.clip.recorded}</p>}
          {clip.state === 'failed' && <p className="muted">{t.prediction.clip[clip.reason]}</p>}
          <RecordingImport />
        </>
      ) : (
        <p className="muted">{t.prediction.clip.needLogin}</p>
      )}
      <p className="muted prediction-notice">{t.prediction.notice}</p>
    </section>
  )
}
