// 녹화 파일 한 편을 판 단위로 잘라 Decision 2로 읽고, 확인한 판을 순서대로 기록한다 (설계 docs/planning/09-prediction-design.md 3장).
import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { readHand } from '@scoreboard/core'
import { DEFAULT_CARD_REGION } from '@scoreboard/vision'
import type { RoundSpan } from '@scoreboard/vision'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { CLIP_MIME_TYPES, readClip, type DecisionResult } from './decisionClient.ts'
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

const RECORDING_TYPES = [...CLIP_MIME_TYPES, 'video/quicktime'] as const

function failureOf(error: unknown): ItemFailure {
  if (error instanceof ApiError && error.code === 'NOT_CONFIGURED') return 'notConfigured'
  if (error instanceof ApiError && error.status === 429) return 'rateLimited'
  return 'unavailable'
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function RecordingImport() {
  const { t, format, locale } = useI18n()
  const { recorder } = useServices()
  const fileInput = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState<Phase>({ phase: 'idle' })
  const [items, setItems] = useState<Item[]>([])
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 })
  const busy = phase.phase === 'scanning' || phase.phase === 'reading'
  const m = t.prediction.recording

  const run = async (file: File) => {
    const controller = new AbortController()
    abort.current = controller
    const { signal } = controller
    setItems([])
    setSelected(new Set())
    let recording: Awaited<ReturnType<typeof openRecording>>
    try {
      recording = await openRecording(file, signal)
    } catch {
      return setPhase({ phase: 'failed', reason: 'unreadable' })
    }
    const collected: Item[] = []
    try {
      setPhase({ phase: 'scanning', fraction: 0 })
      const samples = await scanRecording(recording, DEFAULT_CARD_REGION, (fraction) => setPhase({ phase: 'scanning', fraction }), signal)
      const spans = findRoundSpans(samples, recording.duration)
      if (spans.length === 0) return setPhase({ phase: 'failed', reason: 'noRounds' })
      for (const [index, span] of spans.entries()) {
        if (signal.aborted) break
        setPhase({ phase: 'reading', index, total: spans.length })
        const item: Item = { span }
        try {
          const clip = await extractClip(recording, span, DEFAULT_CARD_REGION, signal)
          item.result = await readClip(clip, 'video/webm')
        } catch (error) {
          if (signal.aborted) break
          item.failure = failureOf(error)
        }
        collected.push(item)
        setItems([...collected])
        // 영상 분석이 연결되지 않았으면 나머지 판도 같으므로 멈춘다.
        if (item.failure === 'notConfigured') break
      }
    } catch {
      if (!signal.aborted && collected.length === 0) return setPhase({ phase: 'failed', reason: 'unreadable' })
    } finally {
      recording.release()
      abort.current = null
    }
    // 신뢰도가 높은 판만 미리 고른다. 애매한 판은 사람이 보고 고른다.
    setSelected(new Set(collected.flatMap((item, index) => (item.result?.verdict === 'accept' ? [index] : []))))
    setPhase({ phase: 'review' })
  }

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!(RECORDING_TYPES as readonly string[]).includes(file.type)) return setPhase({ phase: 'failed', reason: 'unsupported' })
    void run(file)
  }

  const toggle = (index: number) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })

  const recordSelected = () => {
    let count = 0
    for (const [index, item] of items.entries()) {
      const result = item.result
      if (!selected.has(index) || !result) continue
      const { recognition, verdict } = result
      const error = recorder.record(
        { winner: recognition.winner, playerPair: recognition.playerPair, bankerPair: recognition.bankerPair, cards: recognition.cards },
        verdict === 'accept' ? 'auto' : 'confirmed',
      )
      if (error !== null) break
      count += 1
    }
    setItems([])
    setSelected(new Set())
    setPhase({ phase: 'recorded', count })
  }

  const readable = items.filter((item) => item.result && item.result.verdict !== 'reject').length
  const missing = items.length - readable

  return (
    <div className="recording-import">
      <input ref={fileInput} type="file" accept={RECORDING_TYPES.join(',')} hidden data-testid="recording-input" onChange={onPick} />
      {busy ? (
        <button type="button" onClick={() => abort.current?.abort()}>
          {m.stop}
        </button>
      ) : (
        <button type="button" onClick={() => fileInput.current?.click()}>
          {m.pick}
        </button>
      )}
      <p className="muted">{m.hint}</p>
      <p className="muted">{m.disclosure}</p>
      {phase.phase === 'scanning' && <p role="status">{format(m.scanning, { progress: percent.format(phase.fraction) })}</p>}
      {phase.phase === 'reading' && <p role="status">{format(m.reading, { current: phase.index + 1, total: phase.total })}</p>}
      {phase.phase === 'failed' && <p className="muted">{m[phase.reason]}</p>}
      {phase.phase === 'recorded' && <p className="muted">{format(m.recorded, { count: phase.count })}</p>}
      {items.length > 0 && (
        <>
          <ol className="recording-items">
            {items.map((item, index) => {
              const result = item.result
              const hand = result ? readHand(result.recognition.cards) : null
              const selectable = !busy && result !== undefined && result.verdict !== 'reject'
              const label = `${clock(item.span.start)}–${clock(item.span.end)}`
              return (
                <li key={item.span.start}>
                  <label>
                    <input type="checkbox" disabled={!selectable} checked={selected.has(index)} onChange={() => toggle(index)} aria-label={label} />{' '}
                    <span className="muted">{label}</span>{' '}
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
                  </label>
                </li>
              )
            })}
          </ol>
          {phase.phase === 'review' && (
            <>
              {missing > 0 && <p className="muted">{format(m.missing, { count: missing })}</p>}
              <button type="button" disabled={selected.size === 0} onClick={recordSelected}>
                {format(m.recordSelected, { count: selected.size })}
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}
