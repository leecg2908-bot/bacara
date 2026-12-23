// 개발 전용: 화면 공유 시험 페이지 (P0-T1.3). 운영 빌드에는 들어가지 않는다.
// 영상 미리보기, 저장, 전송, 프레임 내용 기록을 만들지 않는다. 숫자만 보여 준다.
import { useEffect, useRef, useState } from 'react'
import { startCapture, type CaptureSession } from './captureSession.ts'
import {
  formatSummary,
  summaryRows,
  updateMemory,
  type MemoryStats,
  type Snapshot,
  type SummaryContext,
} from './probeStats.ts'

/** 이 시간 넘게 Worker의 보고가 없으면 처리가 멈춘 것으로 표시한다. */
const WORKER_SILENT_MS = 3_000

interface Result {
  snapshot: Snapshot
  memory: MemoryStats | null
}

function usedHeapBytes(): number | null {
  const { memory } = performance as Performance & { memory?: { usedJSHeapSize: number } }
  return memory?.usedJSHeapSize ?? null
}

function describeFlow(snapshot: Snapshot): string {
  if (snapshot.flow === 'waiting') return '첫 화면을 기다리는 중'
  if (snapshot.flow === 'receiving') return '새 화면을 받는 중'
  const quiet = Math.floor((snapshot.sinceArrivalMs ?? 0) / 1000)
  return `새 화면 없음 ${quiet}초째. Worker는 동작 중이며, 화면이 움직이지 않으면 정상입니다 (검은 화면이나 멈춤이 아님)`
}

export function CaptureProbe() {
  const [running, setRunning] = useState(false)
  const [starting, setStarting] = useState(false)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [source, setSource] = useState({ method: '-', surface: '-', detectsNewFrames: true })
  const [muted, setMuted] = useState(false)
  const [silent, setSilent] = useState(false)
  const [copied, setCopied] = useState('')
  const session = useRef<CaptureSession | null>(null)
  const abort = useRef<AbortController | null>(null)
  const lastReportAt = useRef(0)

  const finish = (reason: string) => {
    session.current?.stop()
    session.current = null
    setRunning(false)
    setSilent(false)
    setMessage(reason)
  }

  useEffect(() => {
    const cleanUp = () => {
      abort.current?.abort()
      session.current?.stop()
      session.current = null
    }
    const onPageHide = () => {
      cleanUp()
      setRunning(false)
      setMessage('페이지를 벗어나 공유를 끝냈습니다.')
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      cleanUp()
    }
  }, [])

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setSilent(performance.now() - lastReportAt.current > WORKER_SILENT_MS), 1000)
    return () => clearInterval(timer)
  }, [running])

  const start = async () => {
    setStarting(true)
    setMessage('')
    setCopied('')
    setMuted(false)
    abort.current = new AbortController()
    let memory = updateMemory(null, usedHeapBytes())
    try {
      const started = await startCapture(
        {
          onSnapshot(snapshot) {
            lastReportAt.current = performance.now()
            memory = updateMemory(memory, usedHeapBytes())
            setSilent(false)
            setResult({ snapshot, memory })
          },
          onMuted: setMuted,
          onEnded: finish,
        },
        abort.current.signal,
      )
      session.current = started
      lastReportAt.current = performance.now()
      setResult(null)
      setSource({
        method: started.method,
        surface: started.surface,
        detectsNewFrames: started.detectsNewFrames,
      })
      setRunning(true)
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      setMessage(
        name === 'NotAllowedError' || name === 'AbortError'
          ? '화면 선택을 취소했거나 허용하지 않았습니다.'
          : `화면 공유를 시작할 수 없습니다: ${String(error)}`,
      )
    } finally {
      setStarting(false)
    }
  }

  const context: SummaryContext | null = result && {
    method: source.method,
    surface: source.surface,
    userAgent: navigator.userAgent,
    memory: result.memory,
    state: !running
      ? '끝남'
      : silent
        ? `처리 멈춤: Worker 보고가 ${WORKER_SILENT_MS / 1000}초 넘게 없음`
        : muted
          ? '브라우저가 영상을 잠시 보내지 않음 (창 최소화 등)'
          : source.detectsNewFrames
            ? describeFlow(result.snapshot)
            : '읽는 중 (새 화면인지는 알 수 없음)',
  }
  const summary = result && context ? formatSummary(result.snapshot, context) : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary)
      setCopied('복사했습니다.')
    } catch {
      setCopied('복사하지 못했습니다. 아래 글자를 직접 선택해 복사하세요.')
    }
  }

  return (
    <main>
      <h1>PC 캡처 시험 (개발 전용)</h1>
      <p>
        라이브 화면이 있는 <strong>창이나 탭</strong>을 골라 30분 동안 둡니다. 영상은 보여 주거나 저장하거나 보내지
        않습니다.
      </p>
      <p>
        <button type="button" onClick={start} disabled={running || starting}>
          화면 선택
        </button>
        <button type="button" onClick={() => finish('공유를 끝냈습니다.')} disabled={!running}>
          공유 끝내기
        </button>
      </p>
      <p role="status">{message}</p>

      {result && context && (
        <>
          <table>
            <tbody>
              {summaryRows(result.snapshot, context).map(([label, value]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            JS 메모리는 이 페이지의 JavaScript 힙만 잽니다. Worker와 영상 프레임의 메모리는 들어 있지 않으니, Chrome
            작업 관리자(창 메뉴 &gt; 작업 관리자)에서 이 탭과 GPU 프로세스의 메모리를 시작과 끝에 함께 적어 주세요.
          </p>
          <h2>붙여 넣을 요약</h2>
          <p>
            <button type="button" onClick={copy}>
              요약 복사
            </button>
            <span role="status">{copied}</span>
          </p>
          <textarea aria-label="결과 요약" readOnly rows={20} value={summary} />
        </>
      )}
    </main>
  )
}
