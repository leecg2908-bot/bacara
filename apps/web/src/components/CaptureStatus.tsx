import type { CaptureSession } from '@scoreboard/vision'
import { useI18n } from '../i18n/useI18n.ts'
import './captureStatus.css'

type State = CaptureSession['state']

const ICONS: Record<State, string> = {
  idle: 'M8 3.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z',
  calibrating: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  syncing: 'M3 8.5l3.2 3.2L13 5',
  tracking: 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12ZM8 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3Z',
  hold: 'M8 2L14.5 13.5h-13ZM8 6.5v3.2M8 11.6v.01',
  lost: 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12ZM5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6',
}

interface CaptureStatusProps {
  state: State
  /** 로드 판이 가려져 읽지 않는 중. 안드로이드에서 앱을 보거나 떠 있는 창이 겹칠 때 생긴다. */
  isPaused?: boolean
}

/** 기록판과 떠 있는 창이 함께 쓰는 자동 인식 상태. 색만으로 구분하지 않고 그림과 문구를 함께 둔다. */
export function CaptureStatus({ state, isPaused = false }: CaptureStatusProps) {
  const { t } = useI18n()
  const paused = isPaused && state === 'tracking'
  return (
    <span className={`capture-status capture-${paused ? 'paused' : state}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={paused ? 'M5.5 3.5v9M10.5 3.5v9' : ICONS[state]} />
      </svg>
      {paused ? t.auto.paused : t.auto.status[state]}
    </span>
  )
}
