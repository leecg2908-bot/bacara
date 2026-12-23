import { useEffect, useId, useRef, useState } from 'react'
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import type { DerivedRoadName, MainWinner, Roads, Round } from '@scoreboard/core'
import { AskRoadRows } from '../../components/AskRoadRows.tsx'
import { RoadBoard } from '../../components/RoadBoard.tsx'
import type { RoadKind } from '../../components/RoadBoard.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { GUIDE_EXAMPLES, roundsOfGuide } from './guideExamples.ts'

const KINDS: readonly RoadKind[] = ['beadPlate', 'bigRoad', 'eye', 'small', 'cockroach']
const DERIVED: readonly DerivedRoadName[] = ['eye', 'small', 'cockroach']

const rounds = roundsOfGuide()
const roads = buildRoads(rounds)
const ask = buildAskRoad(rounds)

export function RoadGuide() {
  const { t } = useI18n()
  const words = t.about.guide
  const id = useId()
  return (
    <section className="about-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <p>{words.intro}</p>
      <div className="about-color-note">
        <p>
          <strong>{words.colorTitle}</strong>
        </p>
        <p>{words.colorBody}</p>
      </div>
      {KINDS.map((kind) => (
        <RoadExample key={kind} kind={kind} roads={roads} rounds={rounds} />
      ))}
      <AskExample />
    </section>
  )
}

function RoadExample({ kind, roads, rounds }: { kind: RoadKind; roads: Roads; rounds: readonly Round[] }) {
  const { t, format } = useI18n()
  const [selected, setSelected] = useState<number | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const examples = GUIDE_EXAMPLES[kind]
  const example = selected === null ? undefined : examples[selected]
  const index = example ? example.find(roads, rounds) : -1
  const cell = roads[kind][index]

  // 공통 로드 컴포넌트는 구슬판만 강조할 수 있어, 그려진 칸에 표시를 달고 나머지를 흐리게 한다.
  useEffect(() => {
    board.current?.querySelectorAll('[data-mark]').forEach((mark, position) => mark.toggleAttribute('data-highlight', position === index))
  })

  return (
    <article className="panel about-road" aria-label={t.common.road[kind]}>
      <div ref={board} className={cell ? 'about-board about-board-focus' : 'about-board'}>
        <RoadBoard kind={kind} roads={roads} rounds={rounds} />
      </div>
      <p>{t.about.guide[kind]}</p>
      <div className="about-examples">
        {examples.map(({ key }, position) => (
          <button key={key} type="button" className="button" aria-pressed={selected === position} onClick={() => setSelected(selected === position ? null : position)}>
            {t.about.example[key]}
          </button>
        ))}
      </div>
      <p className="visually-hidden" role="status">
        {example && cell ? format(t.about.example.highlighted, { road: t.common.road[kind], label: t.about.example[example.key], col: cell.col + 1, row: cell.row + 1 }) : ''}
      </p>
    </article>
  )
}

function AskExample() {
  const { t } = useI18n()
  const [winner, setWinner] = useState<MainWinner | null>(null)
  const id = useId()
  const preview = (road: DerivedRoadName) => {
    const cell = winner && ask.previewCells[winner][road]
    const color = winner && ask[winner][road]
    return cell && color ? { ...cell, color } : null
  }
  return (
    <article className="panel about-road" aria-labelledby={id}>
      <h3 id={id}>{t.common.road.askRoad}</h3>
      <p>{t.about.guide.askRoad}</p>
      <AskRoadRows ask={ask} onPreview={setWinner} />
      <div className="about-ask-boards">
        {DERIVED.map((road) => (
          <RoadBoard key={road} kind={road} roads={roads} rounds={rounds} preview={preview(road)} region={false} />
        ))}
      </div>
    </article>
  )
}
