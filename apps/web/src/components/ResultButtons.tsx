import type { Winner } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import './resultButtons.css'

/** 테이블의 자리 순서와 같다 (디자인 시스템 6장). */
const ORDER: readonly Winner[] = ['player', 'tie', 'banker']

export function ResultButtons({ disabled, onRecord }: { disabled?: boolean; onRecord: (winner: Winner) => void }) {
  const { t } = useI18n()
  return (
    <div className="result-buttons">
      {ORDER.map((winner) => (
        <button key={winner} type="button" className={`result-button result-${winner}`} disabled={disabled} onClick={() => onRecord(winner)}>
          {t.common.winner[winner]}
        </button>
      ))}
    </div>
  )
}
