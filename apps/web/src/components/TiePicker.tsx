import { useId } from 'react'
import type { TiePlan } from '@scoreboard/vision'
import { useI18n } from '../i18n/useI18n.ts'
import './tiePicker.css'

interface TiePickerProps {
  plan: TiePlan
  /** 자리마다 정한 타이 수. plan.spots와 순서가 같다. */
  ties: readonly number[]
  /** 로드 판이 작게 보여 자리가 늘었다. 창을 키우면 줄어든다. */
  isSmall?: boolean
  onChange: (index: number, count: number) => void
}

/** 화면만으로 알 수 없는 타이의 자리를 사용자가 정한다. 미리 골라 두지 않는다. */
export function TiePicker({ plan, ties, isSmall, onChange }: TiePickerProps) {
  const { t, format } = useI18n()
  const words = t.capture.ties
  const id = useId()
  const left = plan.total - ties.reduce((sum, count) => sum + count, 0)
  // 첫 칸에 타이가 표시돼 있으면 첫 결과의 앞이나 뒤에 적어도 한 번은 놓아야 한다. 초록 기운만 있으면 비워도 된다.
  const isFirst = (index: number) => (plan.spots[index]?.after ?? 2) < 2
  const needsFirst = plan.spots.some((spot, index) => isFirst(index) && !spot.isFaint) && !ties.some((count, index) => isFirst(index) && count > 0)

  return (
    <fieldset className="ties">
      <legend>{words.title}</legend>
      <p>{words.hint}</p>
      {isSmall && <p className="alert alert-warn">{words.enlarge}</p>}
      <ul>
        {plan.spots.map(({ after, col, row, winner, known }, index) => {
          const count = ties[index] ?? 0
          const name = after === 0 ? words.before : format(words.after, { col: col + 1, row: row + 1, winner: t.common.winner[winner] })
          const isLeast = count <= known
          const isMost = left - (needsFirst && !isFirst(index) ? 1 : 0) <= 0
          // 막힌 버튼은 초점을 잃으므로 disabled 대신 aria-disabled를 쓴다. 이어서 다른 자리를 고칠 수 있게 한다.
          return (
            <li key={after}>
              <span id={`${id}-${after}`}>{name}</span>
              <button type="button" className="button" aria-label={format(words.less, { place: name })} aria-disabled={isLeast} onClick={() => !isLeast && onChange(index, count - 1)}>
                <span aria-hidden="true">−</span>
              </button>
              <output aria-labelledby={`${id}-${after}`}>{format(words.times, { count })}</output>
              <button type="button" className="button" aria-label={format(words.more, { place: name })} aria-disabled={isMost} onClick={() => !isMost && onChange(index, count + 1)}>
                <span aria-hidden="true">+</span>
              </button>
            </li>
          )
        })}
      </ul>
      <p role="status">{left > 0 ? format(needsFirst && left === 1 ? words.leftFirst : words.left, { count: left }) : words.done}</p>
    </fieldset>
  )
}
