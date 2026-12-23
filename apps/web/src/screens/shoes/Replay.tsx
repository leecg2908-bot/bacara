import { useI18n } from '../../i18n/useI18n.ts'

interface ReplaySliderProps {
  position: number
  total: number
  onChange: (position: number) => void
}

/** 0판부터 마지막 판까지 볼 시점. 손가락으로 한 판을 맞추기 어려워 앞뒤 버튼을 함께 둔다. */
export function ReplaySlider({ position, total, onChange }: ReplaySliderProps) {
  const { t, format } = useI18n()
  return (
    <div className="replay-slider">
      <button type="button" className="button" aria-label={t.shoes.detail.previous} disabled={position <= 0} onClick={() => onChange(position - 1)}>
        <span aria-hidden="true">‹</span>
      </button>
      <input
        type="range"
        min={0}
        max={total}
        value={position}
        aria-label={t.shoes.detail.slider}
        aria-valuetext={format(t.shoes.detail.positionSpoken, { position })}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <button type="button" className="button" aria-label={t.shoes.detail.next} disabled={position >= total} onClick={() => onChange(position + 1)}>
        <span aria-hidden="true">›</span>
      </button>
      <output>{format(t.shoes.detail.position, { position, total })}</output>
    </div>
  )
}
