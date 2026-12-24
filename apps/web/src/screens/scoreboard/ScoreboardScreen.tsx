import { useMemo, useState } from 'react'
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import type { DerivedRoadName, MainWinner, Round } from '@scoreboard/core'
import { useRecorder, useSettings } from '../../app/ServicesContext.ts'
import { RoadBoard } from '../../components/RoadBoard.tsx'
import { EditRoundDialog } from '../../dialogs/EditRoundDialog.tsx'
import { FirstVisitDialog } from '../../dialogs/FirstVisitDialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { ActionBar } from './ActionBar.tsx'
import { AskPanel } from './AskPanel.tsx'
import { BoardStatus } from './BoardStatus.tsx'
import { CaptureBar } from './CaptureBar.tsx'
import { HoldPanel } from './HoldPanel.tsx'
import { InputPanel } from './InputPanel.tsx'
import { StatsPanel } from './StatsPanel.tsx'
import './scoreboard.css'

const DERIVED: readonly DerivedRoadName[] = ['eye', 'small', 'cockroach']
const NO_ROUNDS: readonly Round[] = []

export function ScoreboardScreen() {
  const { t } = useI18n()
  const { shoe } = useRecorder()
  const { onboardingAcceptedAt } = useSettings()
  const rounds = shoe?.rounds ?? NO_ROUNDS
  const roads = useMemo(() => buildRoads(rounds), [rounds])
  const ask = useMemo(() => buildAskRoad(rounds), [rounds])
  const [previewed, setPreviewed] = useState<MainWinner | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  // 고치던 판이 사라지면(자동으로 시작한 새 슈, 다른 탭) 잊는다. 남겨 두면 그 판이 돌아올 때 대화상자가 저절로 열린다.
  if (editingId && !rounds.some((round) => round.id === editingId)) setEditingId(null)

  const previews = useMemo(() => {
    const cellOf = (road: DerivedRoadName) => {
      const cell = previewed && ask.previewCells[previewed][road]
      const color = previewed && ask[previewed][road]
      return cell && color ? { ...cell, color } : null
    }
    return { eye: cellOf('eye'), small: cellOf('small'), cockroach: cellOf('cockroach') }
  }, [ask, previewed])

  return (
    <AppShell title={t.board.title} variant="board" records status={<BoardStatus />}>
      <CaptureBar />
      <div className="board">
        <section className="board-roads" aria-label={t.board.roads}>
          <RoadBoard kind="bigRoad" roads={roads} rounds={rounds} headingLevel={2} />
          <RoadBoard kind="beadPlate" roads={roads} rounds={rounds} headingLevel={2} onSelectRound={(index) => setEditingId(rounds[index]?.id ?? null)} />
          <div className="board-derived">
            {DERIVED.map((road) => (
              <RoadBoard key={road} kind={road} roads={roads} rounds={rounds} headingLevel={2} preview={previews[road]} />
            ))}
          </div>
          {rounds.length === 0 && <p className="board-empty">{t.board.empty}</p>}
        </section>
        <AskPanel ask={ask} onPreview={setPreviewed} />
        <InputPanel />
        <StatsPanel rounds={rounds} />
        <ActionBar />
      </div>
      {editingId && <EditRoundDialog rounds={rounds} roundId={editingId} onSelect={setEditingId} onClose={() => setEditingId(null)} />}
      <HoldPanel onEdit={setEditingId} />
      {onboardingAcceptedAt === undefined && <FirstVisitDialog />}
    </AppShell>
  )
}
