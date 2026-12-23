import type { Winner } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { MARK_LETTERS } from './markLetters.ts'
import './resultButtons.css'

/** 테이블의 자리 순서와 같다 (디자인 시스템 6장). */
const ORDER: readonly Winner[] = ['player', 'tie', 'banker']

export function ResultButtons({ disabled, onRecord }: { disabled?: boolean; onRecord: (winner: Winner) => void }) {
  const { t } = useI18n()
  const letters = MARK_LETTERS[useSettings().markStyle]
  return (
    <div className="result-buttons">
      {ORDER.map((winner) => (
        <button key={winner} type="button" className={`result-button result-${winner}`} disabled={disabled} onClick={() => onRecord(winner)}>
          {/* 구슬판과 같은 문자. 중국어처럼 이름과 같으면 한 번만 쓴다. */}
          {letters[winner] !== t.common.winner[winner] && (
            <span className="result-letter" aria-hidden="true">
              {letters[winner]}
            </span>
          )}
          <span>{t.common.winner[winner]}</span>
        </button>
      ))}
    </div>
  )
}
