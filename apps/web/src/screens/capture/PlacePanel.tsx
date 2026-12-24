import { useId } from 'react'
import type { BoardCounts } from '@scoreboard/vision'
import { useCapture, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'

export function PlacePanel() {
  const { t, format } = useI18n()
  const words = t.capture.place
  const { capture, android } = useServices()
  const { region, board, candidates, problem, tiePlan, isCovered } = useCapture()
  const id = useId()
  const counts = board?.counts
  return (
    <section className="panel capture-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <p>{words.body}</p>
      <p className="muted">{android ? t.android.place.keys : words.keys}</p>
      <div className="capture-reading">
        <h3>{words.reading}</h3>
        {/* 0.5초마다 새로 읽지만 문구가 같으면 글자가 바뀌지 않아 화면 낭독기가 되풀이하지 않는다. */}
        <div aria-live="polite">
          {isCovered ? (
            <p>{t.android.place.covered}</p>
          ) : (
            <>
              {counts && (
                <p>
                  {format(t.board.count, { count: counts.total })} · <CountsText counts={counts} />
                </p>
              )}
              <p>{problem && !tiePlan ? t.capture.problem[problem] : (tiePlan || candidates.length > 0) && words.readable}</p>
            </>
          )}
        </div>
      </div>
      <div className="capture-actions">
        <button type="button" className="button button-primary" disabled={!region} onClick={() => capture.confirmRegion()}>
          {words.confirm}
        </button>
        {android && isCovered && (
          <button type="button" className="button" onClick={android.leave}>
            {t.android.live.go}
          </button>
        )}
      </div>
    </section>
  )
}

/** 뱅커 10 · 플레이어 11 · 타이 1 */
export function CountsText({ counts }: { counts: BoardCounts }) {
  const { t } = useI18n()
  return (['banker', 'player', 'tie'] as const).map((winner) => `${t.common.winner[winner]} ${counts[winner]}`).join(' · ')
}
