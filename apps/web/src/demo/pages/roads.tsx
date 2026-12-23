import { useState } from 'react'
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import type { MainWinner } from '@scoreboard/core'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { AskRoadRows } from '../../components/AskRoadRows.tsx'
import { RoadBoard } from '../../components/RoadBoard.tsx'
import { fakeServices, roundsOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const EIGHTY = 'BbPPTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpPBBBBPPBPBPTBPPBBPBBBPPPBPBPPBTBBBPBPPB'

function RoadsDemo({ text }: { text: string }) {
  const rounds = roundsOf(text)
  const [ask] = useState(() => buildAskRoad(rounds))
  const roads = buildRoads(rounds)
  const [winner, setWinner] = useState<MainWinner | null>(null)
  const preview = (road: 'eye' | 'small' | 'cockroach') => {
    const cell = winner && ask.previewCells[winner][road]
    const color = winner && ask[winner][road]
    return cell && color ? { ...cell, color } : null
  }
  return (
    <main style={{ display: 'grid', gap: 12, padding: 12 }}>
      <RoadBoard kind="bigRoad" roads={roads} rounds={rounds} />
      <RoadBoard kind="beadPlate" roads={roads} rounds={rounds} onSelectRound={() => {}} highlight={[4]} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {(['eye', 'small', 'cockroach'] as const).map((road) => <RoadBoard key={road} kind={road} roads={roads} rounds={rounds} preview={preview(road)} />)}
      </div>
      <AskRoadRows ask={ask} onPreview={setWinner} />
      <AskRoadRows ask={ask} compact />
    </main>
  )
}
const show = (text: string, markStyle: 'latin' | 'hanzi' = 'latin') => () => (
  <ServicesContext value={fakeServices({ settings: { markStyle } }).services}><RoadsDemo text={text} /></ServicesContext>
)

export const demo: Demo = {
  path: 'p2-s0-t2',
  title: '로드 표시',
  states: { empty: show(''), rounds12: show('BPPPBPPPPPBP'), rounds80: show(EIGHTY), hanzi: show(EIGHTY, 'hanzi'), longTail: show(`${'B'.repeat(12)}${'P'.repeat(10)}BP`), leadingTie: show('TT') },
}
