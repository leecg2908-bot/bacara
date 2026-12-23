import { useState } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import type { Handle, Point } from './regionGeometry.ts'

const DIRECTIONS = [
  { name: 'left', by: { x: -1, y: 0 }, path: 'M19 12H5M11 6L5 12L11 18' },
  { name: 'up', by: { x: 0, y: -1 }, path: 'M12 19V5M6 11L12 5L18 11' },
  { name: 'down', by: { x: 0, y: 1 }, path: 'M12 5V19M6 13L12 19L18 13' },
  { name: 'right', by: { x: 1, y: 0 }, path: 'M5 12H19M13 6L19 12L13 18' },
] as const

interface RegionPadProps {
  handle: Handle
  /** 고른 손잡이의 지금 위치 */
  point: Point
  onMove: (by: Point) => void
}

/** 고른 손잡이를 끌지 않고 옮기는 버튼. 손가락이 로드를 가리지 않는다. */
export function RegionPad({ handle, point, onMove }: RegionPadProps) {
  const { t, format } = useI18n()
  const words = t.capture.place
  const [isBig, setBig] = useState(false)
  const distance = isBig ? 10 : 1
  return (
    <div className="region-pad" role="group" aria-label={words[handle]}>
      <span aria-hidden="true">{words[handle]}</span>
      {DIRECTIONS.map(({ name, by, path }) => (
        <button
          key={name}
          type="button"
          className="button region-arrow"
          aria-label={format(words.position, { handle: words[name], ...point })}
          onClick={() => onMove({ x: by.x * distance, y: by.y * distance })}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ))}
      <button type="button" className="button" aria-pressed={isBig} onClick={() => setBig(!isBig)}>
        {words.bigStep}
      </button>
    </div>
  )
}
