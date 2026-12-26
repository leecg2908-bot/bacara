// 녹화 파일 한 편을 판 단위로 잘라 Decision 2로 읽고, 확인한 판을 순서대로 기록한다 (설계 docs/planning/09-prediction-design.md 3장).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { readHand } from '@scoreboard/core'
import type { Round } from '@scoreboard/core'
import { DEFAULT_CARD_REGION } from '@scoreboard/vision'
import type { RoundSpan } from '@scoreboard/vision'
import { useDevice, useRecorder, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, returnFocus } from '../../layout/keepFocus.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { isRecordingFile, readClip, RECORDING_MIME_TYPES, type DecisionResult } from './decisionClient.ts'
import { extractClip, findRoundSpans, openRecording, scanRecording } from './recordingSegmenter.ts'

type ItemFailure = 'notConfigured' | 'unavailable' | 'rateLimited'
interface Item {
  span: RoundSpan
  result?: DecisionResult
  failure?: ItemFailure
}

type Phase =
  | { phase: 'idle' }
  | { phase: 'scanning'; fraction: number }
  | { phase: 'reading'; index: number; total: number }
  | { phase: 'review' }
  | { phase: 'recorded'; count: number }
  | { phase: 'failed'; reason: 'unreadable' | 'noRounds' | 'unsupported' }

const RECORDING_ACCEPT = ['.mp4', '.webm', '.mov', ...RECORDING_MIME_TYPES].join(',')

function failureOf(error: unknown): ItemFailure {
  if (error instanceof ApiError && error.code === 'NOT_CONFIGURED') return 'notConfigured'
  if (error instanceof ApiError && error.status === 429) return 'rateLimited'
  return 'unavailable'
}

function makeRoundId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function RecordingImport() {
  const { t, format, locale } = useI18n()
  const { isWriter } = useDevice()
  const { shoe } = useRecorder()
  const { recorder, account: accountService, android } = useServices()
  const id = useId()
  const disclosureId = useId()
  const pickButton = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState<Phase>({ phase: 'idle' })
  const [items, setItems] = useState<Item[]>([])
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [recordError, setRecordError] = useState(false)
  const [trackedShoeId, setTrackedShoeId] = useState<string | null>(shoe?.id ?? null)

  const currentShoeId = shoe?.id ?? null
  if (trackedShoeId !== currentShoeId) {
    setTrackedShoeId(currentShoeId)
    // 기록하던 슈가 다른 슈로 바뀌었으면 이전 슈에서 읽던 목록을 비운다.
    if (trackedShoeId !== null) {
      setItems([])
      setSelected(new Set())
      setRecordError(false)
      if (phase.phase !== 'idle') setPhase({ phase: 'idle' })
    }
  }

  const lastShoeId = useRef(currentShoeId)
  useEffect(() => {
    if (lastShoeId.current !== null && lastShoeId.current !== currentShoeId) abort.current?.abort()
    lastShoeId.current = currentShoeId
  }, [currentShoeId])

  useEffect(() => () => abort.current?.abort(), [])

  const percent = useMemo(() => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }), [locale])
  const busy = phase.phase === 'scanning' || phase.phase === 'reading'
  const m = t.prediction.recording

  const stop = () => {
    abort.current?.abort()
    requestAnimationFrame(() => {
      pickButton.current?.focus()
      keepFocus()
    })
  }

  const run = async (file: File) => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const { signal } = controller
    setItems([])
    setSelected(new Set())
    setRecordError(false)
    let recording: Awaited<ReturnType<typeof openRecording>>
    try {
      recording = await openRecording(file, signal)
    } catch {
      if (abort.current === controller) abort.current = null
      if (signal.aborted) return setPhase({ phase: 'idle' })
      return setPhase({ phase: 'failed', reason: 'unreadable' })
    }
    const collected: Item[] = []
    try {
      setPhase({ phase: 'scanning', fraction: 0 })
      const samples = await scanRecording(
        recording,
        DEFAULT_CARD_REGION,
        (fraction) => {
          if (!signal.aborted) setPhase({ phase: 'scanning', fraction })
        },
        signal,
      )
      const spans = findRoundSpans(samples, recording.duration)
      if (spans.length === 0) return setPhase({ phase: 'failed', reason: 'noRounds' })
      for (const [index, span] of spans.entries()) {
        if (signal.aborted) break
        setPhase({ phase: 'reading', index, total: spans.length })
        const item: Item = { span }
        let unauthorized = false
        try {
          const clip = await extractClip(recording, span, DEFAULT_CARD_REGION, signal)
          if (signal.aborted) break
          item.result = await readClip(clip, 'video/webm', { signal, fetcher: android?.apiFetch })
          if (signal.aborted) break
        } catch (error) {
          if (signal.aborted) break
          if (error instanceof ApiError && error.status === 401) {
            unauthorized = true
            void accountService.refresh()
          }
          item.failure = failureOf(error)
        }
        collected.push(item)
        setItems([...collected])
        // 영상 분석이 연결되지 않았거나 로그인이 만료됐으면 나머지 판도 같으므로 멈춘다.
        if (item.failure === 'notConfigured' || unauthorized) break
      }
    } catch {
      if (!signal.aborted && collected.length === 0) return setPhase({ phase: 'failed', reason: 'unreadable' })
    } finally {
      recording.release()
      if (abort.current === controller) abort.current = null
    }
    if (signal.aborted && collected.length === 0) {
      setPhase({ phase: 'idle' })
      return
    }
    // 신뢰도가 높은 판만 미리 고른다. 애매한 판은 사람이 보고 고른다.
    setSelected(new Set(collected.flatMap((item, index) => (item.result?.verdict === 'accept' ? [index] : []))))
    setPhase({ phase: 'review' })
  }

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !isWriter) return
    if (!isRecordingFile(file)) return setPhase({ phase: 'failed', reason: 'unsupported' })
    void run(file)
  }

  const toggle = (index: number) => {
    setRecordError(false)
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const recordSelected = () => {
    const pressed = document.activeElement
    const now = Date.now()
    const chosen: Round[] = []
    for (const [index, item] of items.entries()) {
      const result = item.result
      if (!selected.has(index) || !result) continue
      const { recognition, verdict } = result
      chosen.push({
        id: makeRoundId(),
        winner: recognition.winner,
        playerPair: recognition.playerPair,
        bankerPair: recognition.bankerPair,
        cards: [...recognition.cards],
        source: verdict === 'accept' ? 'auto' : 'confirmed',
        recordedAt: now + chosen.length,
      })
    }
    if (chosen.length === 0) return
    const error = recorder.dispatch({ type: 'append', rounds: chosen })
    if (error !== null) {
      setRecordError(true)
      returnFocus(pressed)
      return
    }
    setRecordError(false)
    setItems([])
    setSelected(new Set())
    setPhase({ phase: 'recorded', count: chosen.length })
    requestAnimationFrame(() => {
      pickButton.current?.focus()
      keepFocus()
    })
  }

  const readable = items.filter((item) => item.result && item.result.verdict !== 'reject').length
  const missing = items.length - readable

  return (
    <div className="recording-import">
      <input
        ref={fileInput}
        type="file"
        accept={android ? undefined : RECORDING_ACCEPT}
        hidden
        data-testid="recording-input"
        onChange={onPick}
      />
      <p className="muted">{m.hint}</p>
      <p className="muted" id={disclosureId}>{m.disclosure}</p>
      <div className="prediction-actions">
        {busy ? (
          <button type="button" className="button" onClick={stop}>
            {m.stop}
          </button>
        ) : (
          <button
            ref={pickButton}
            type="button"
            className="button"
            aria-describedby={disclosureId}
            disabled={!isWriter}
            onClick={() => fileInput.current?.click()}
          >
            {m.pick}
          </button>
        )}
      </div>
      {phase.phase === 'scanning' && <p role="status">{format(m.scanning, { progress: percent.format(phase.fraction) })}</p>}
      {phase.phase === 'reading' && <p role="status">{format(m.reading, { current: phase.index + 1, total: phase.total })}</p>}
      {phase.phase === 'failed' && <p className="prediction-error" role="alert">{m[phase.reason]}</p>}
      {phase.phase === 'recorded' && <p className="muted" role="status">{format(m.recorded, { count: phase.count })}</p>}
      {items.length > 0 && (
        <>
          <ol className="recording-items">
            {items.map((item, index) => {
              const result = item.result
              const hand = result ? readHand(result.recognition.cards) : null
              const selectable = !busy && isWriter && result !== undefined && result.verdict !== 'reject'
              const label = `${clock(item.span.start)}–${clock(item.span.end)}`
              const detailId = `${id}-item-${index}`
              return (
                <li key={item.span.start}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={!selectable}
                      checked={selected.has(index)}
                      onChange={() => toggle(index)}
                      aria-label={label}
                      aria-describedby={detailId}
                    />
                    <span className="muted">{label}</span>
                    <span id={detailId}>
                      {result && hand ? (
                        <>
                          {format(t.prediction.clip.summary, {
                            player: hand.playerCards.join('+'),
                            banker: hand.bankerCards.join('+'),
                            winner: t.common.winner[result.recognition.winner],
                            confidence: percent.format(result.recognition.minConfidence),
                          })}
                          {result.verdict === 'reject' && <> · {m.rejected}</>}
                          {!result.recognition.consistent && <> · {m.mismatch}</>}
                        </>
                      ) : (
                        m.failure[item.failure ?? 'unavailable']
                      )}
                    </span>
                  </label>
                </li>
              )
            })}
          </ol>
          {phase.phase === 'review' && (
            <>
              {missing > 0 && <p className="muted">{format(m.missing, { count: missing })}</p>}
              {recordError && <p className="prediction-error" role="alert">{m.recordFailed}</p>}
              <div className="prediction-actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={selected.size === 0 || !isWriter}
                  onClick={recordSelected}
                >
                  {format(m.recordSelected, { count: selected.size })}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
