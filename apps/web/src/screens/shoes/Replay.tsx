import { useI18n } from '../../i18n/useI18n.ts'

interface ReplaySliderProps {
  position: number
  total: number
  onChange: (position: number) => void
}

/** 0판부터 마지막 판까지 볼 시점. 손가락으로 한 판을 맞추기 어려워 앞뒤 버튼을 함께 둔다. */
export function ReplaySlider({ position, total, onChange }: ReplaySliderProps) {
  const { t, format } = useI18n()
  // 끝에 닿아 막힌 버튼은 초점을 잃으므로 disabled 대신 aria-disabled를 쓴다. 이어서 반대쪽으로 갈 수 있게 한다.
  const atStart = position <= 0
  const atEnd = position >= total
  return (
    <div className="replay-slider">
      <button type="button" className="button" aria-label={t.shoes.detail.previous} aria-disabled={atStart} onClick={() => !atStart && onChange(position - 1)}>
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
      <button type="button" className="button" aria-label={t.shoes.detail.next} aria-disabled={atEnd} onClick={() => !atEnd && onChange(position + 1)}>
        <span aria-hidden="true">›</span>
      </button>
      <output>{format(t.shoes.detail.position, { position, total })}</output>
    </div>
  )
}
