// 다음 판 확률 추정 패널 (설계 docs/planning/09-prediction-design.md d). 실험 기능이라 features.prediction이 켜진 빌드에서만 그린다.
import { useId, useMemo, useState } from 'react'
import { currentStreak, predictProbabilities, winnerSequence } from '@scoreboard/core'
import type { Probability, Round } from '@scoreboard/core'
import { useAccount } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { predictWithGoogleModel } from './predictionClient.ts'
import './predictionPanel.css'

type GoogleState = { state: 'idle' } | { state: 'loading' } | { state: 'done'; probabilities: Probability } | { state: 'failed'; reason: 'notConfigured' | 'unavailable' }

const OUTCOMES = ['banker', 'player', 'tie'] as const

export function PredictionPanel({ rounds }: { rounds: readonly Round[] }) {
  const { t, format, locale } = useI18n()
  const account = useAccount()
  const id = useId()
  const prediction = useMemo(() => predictProbabilities(rounds), [rounds])
  const streak = useMemo(() => currentStreak(winnerSequence(rounds)), [rounds])
  const [google, setGoogle] = useState<GoogleState>({ state: 'idle' })
  const percent = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale],
  )

  const analyze = async () => {
    setGoogle({ state: 'loading' })
    try {
      setGoogle({ state: 'done', probabilities: await predictWithGoogleModel(winnerSequence(rounds)) })
    } catch (error) {
      const reason = error instanceof ApiError && error.code === 'NOT_CONFIGURED' ? 'notConfigured' : 'unavailable'
      setGoogle({ state: 'failed', reason })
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

  return (
    <section className="panel prediction" aria-labelledby={id}>
      <h2 id={id}>{t.prediction.title}</h2>
      {rounds.length === 0 ? (
        <p className="muted">{t.prediction.empty}</p>
      ) : (
        <>
          {rows(prediction.probabilities)}
          <p className="muted">{format(t.prediction.sample, { count: prediction.sampleRounds })}</p>
          {prediction.observedWeight < 0.2 && <p className="muted">{t.prediction.sampleFew}</p>}
          {streak && <p className="muted">{format(t.prediction.streak, { winner: t.common.winner[streak.winner], length: streak.length })}</p>}
          {account.status === 'signed-in' ? (
            <>
              {google.state === 'done' && (
                <>
                  <h3>{t.prediction.google.result}</h3>
                  {rows(google.probabilities)}
                </>
              )}
              <button type="button" disabled={google.state === 'loading'} onClick={analyze}>
                {google.state === 'loading' ? t.prediction.google.analyzing : t.prediction.google.analyze}
              </button>
              {google.state === 'failed' && <p className="muted">{t.prediction.google[google.reason]}</p>}
            </>
          ) : (
            <p className="muted">{t.prediction.google.needLogin}</p>
          )}
        </>
      )}
      <p className="muted prediction-notice">{t.prediction.notice}</p>
    </section>
  )
}
