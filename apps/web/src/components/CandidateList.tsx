import { useId } from 'react'
import type { Winner } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import { BeadStrip, differingParts } from './BeadStrip.tsx'
import './candidateList.css'

interface CandidateListProps {
  candidates: ReadonlyArray<readonly Winner[]>
  /** 고른 후보의 위치. 고르기 전에는 null */
  value: number | null
  onChange: (index: number) => void
}

/** 화면만으로 정할 수 없는 판의 순서를 사용자가 고른다. 미리 골라 두지 않는다. */
export function CandidateList({ candidates, value, onChange }: CandidateListProps) {
  const { t, format } = useI18n()
  const words = t.auto.candidates
  const name = useId()
  const parts = differingParts(candidates)

  return (
    <fieldset className="candidates">
      <legend>{words.title}</legend>
      <p className="muted">{words.hint}</p>
      {candidates.map((winners, index) => (
        <label key={index} className="candidate">
          <input type="radio" name={name} checked={value === index} onChange={() => onChange(index)} />
          <span className="candidate-body">
            <span>{format(words.option, { number: index + 1 })}</span>
            {parts.map((part) => (
              <span key={part.indexes[0]} className="candidate-part">
                <span className="muted">{format(words.range, { from: (part.indexes[0] ?? 0) + 1, to: (part.indexes.at(-1) ?? 0) + 1 })}</span>
                <BeadStrip sequences={candidates} winners={winners} part={part} />
              </span>
            ))}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
