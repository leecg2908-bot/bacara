import { useCallback, useMemo, useRef, useState } from 'react'
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import type { DerivedRoadName, MainWinner, Shoe } from '@scoreboard/core'
import { useDevice, useRecorder } from '../../app/ServicesContext.ts'
import { AskRoadRows } from '../../components/AskRoadRows.tsx'
import { RoadBoard } from '../../components/RoadBoard.tsx'
import { RoundCards } from '../../components/RoundCards.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { Link, navigate } from '../../router.tsx'
import type { ShoeStore } from '../../state/types.ts'
import { withRecorded } from '../../state/withRecorded.ts'
import { LoadFailure } from './LoadFailure.tsx'
import { ReplaySlider } from './Replay.tsx'
import { RoundTable } from './RoundTable.tsx'
import { ShoeActions } from './ShoeActions.tsx'
import { ShoeHeader } from './ShoeHeader.tsx'
import { useDeleteShoe } from './useDeleteShoe.ts'
import { useStored } from './useStored.ts'
import './shoeDetail.css'

const DERIVED: readonly DerivedRoadName[] = ['eye', 'small', 'cockroach']

export function ShoeDetailScreen({ shoeId }: { shoeId: string }) {
  const { t } = useI18n()
  return (
    <AppShell title={t.shoes.detail.title} records>
      <Detail shoeId={shoeId} />
    </AppShell>
  )
}

/** 이름만 바뀌었으면 판 배열을 그대로 써서 로드를 다시 계산하지 않는다. */
function useShoe(shoeId: string) {
  const previous = useRef<Shoe | undefined>(undefined)
  const read = useCallback(
    async (shoes: ShoeStore) => {
      let shoe = await shoes.get(shoeId)
      if (shoe && JSON.stringify(shoe.rounds) === JSON.stringify(previous.current?.rounds)) {
        shoe = { ...shoe, rounds: previous.current!.rounds }
      }
      previous.current = shoe
      return shoe
    },
    [shoeId],
  )
  return useStored(read)
}

function Detail({ shoeId }: { shoeId: string }) {
  const { t } = useI18n()
  const { result, failed, retry } = useShoe(shoeId)
  const { shoe: recording, isOvertaken } = useRecorder()
  const stored = result?.data
  const isKnown = stored !== undefined || recording?.id === shoeId
  const shown = useMemo(() => (isKnown ? withRecorded(stored, recording, isOvertaken) : undefined), [isKnown, stored, recording, isOvertaken])
  const deleteShoe = useDeleteShoe()
  /** 삭제해 화면을 떠나는 동안에는 '찾을 수 없음'을 보이지 않는다. */
  const [leaving, setLeaving] = useState<Shoe | null>(null)

  if (!result && !leaving) return failed ? <LoadFailure onRetry={retry} /> : <p className="muted">{t.common.loading}</p>
  const shoe = leaving ?? shown
  if (!shoe || (!leaving && shoe.deletedAt !== undefined)) {
    return (
      <div className="shoe-missing panel">
        <p>{t.shoes.detail.notFound}</p>
        <Link to="/shoes" className="button button-primary">
          {t.shoes.detail.back}
        </Link>
      </div>
    )
  }

  const remove = async (isKeyboard: boolean) => {
    const focusContent = () => document.getElementById('content')?.focus()
    setLeaving(shoe)
    try {
      await deleteShoe(shoe, {
        onHidden: () => navigate('/shoes'),
        onRestored: focusContent,
        onLeave: isKeyboard ? focusContent : undefined,
      })
    } catch (error) {
      setLeaving(null)
      throw error
    }
  }

  return (
    <>
      {failed && <LoadFailure onRetry={retry} />}
      <Replay shoe={shoe} onDelete={remove} />
    </>
  )
}

function Replay({ shoe, onDelete }: { shoe: Shoe; onDelete: (isKeyboard: boolean) => Promise<void> }) {
  const { t, format } = useI18n()
  const { isWriter } = useDevice()
  /** null이면 마지막 판을 따라간다. */
  const [chosen, setChosen] = useState<number | null>(null)
  const total = shoe.rounds.length
  const position = Math.min(chosen ?? total, total)
  const select = useCallback((next: number) => setChosen(next >= total ? null : next), [total])
  const selectBead = useCallback((index: number) => select(index + 1), [select])

  // 저장된 판은 바꾸지 않고 앞부분만 잘라 그린다.
  const rounds = useMemo(() => shoe.rounds.slice(0, position), [shoe.rounds, position])
  const roads = useMemo(() => buildRoads(rounds), [rounds])
  const ask = useMemo(() => buildAskRoad(rounds), [rounds])
  const shown = rounds.at(-1)
  const hasCards = useMemo(() => shoe.rounds.some(({ cards }) => cards), [shoe.rounds])
  const [pointed, setPointed] = useState<MainWinner | null>(null)
  const preview = (road: DerivedRoadName) => {
    const cell = pointed && ask.previewCells[pointed][road]
    const color = pointed && ask[pointed][road]
    return cell && color ? { ...cell, color } : null
  }

  return (
    <div className="shoe-detail">
      <ShoeHeader shoe={shoe} canEdit={isWriter} />
      <section className="replay" aria-label={t.shoes.detail.roads}>
        <ReplaySlider position={position} total={total} onChange={select} />
        <RoadBoard kind="bigRoad" roads={roads} rounds={rounds} />
        <RoadBoard kind="beadPlate" roads={roads} rounds={rounds} onSelectRound={selectBead} selectLabel="goTo" />
        <div className="replay-derived">
          {DERIVED.map((road) => (
            <RoadBoard key={road} kind={road} roads={roads} rounds={rounds} preview={preview(road)} />
          ))}
        </div>
        {/* 카드가 하나도 없는 슈에서는 자리를 차지하지 않는다. */}
        {hasCards && shown && (
          <div className="replay-cards panel">
            {shown.cards ? (
              <RoundCards title={format(t.shoes.detail.cards.title, { number: position })} cards={shown.cards} />
            ) : (
              <p className="muted">{format(t.shoes.detail.cards.none, { number: position })}</p>
            )}
          </div>
        )}
      </section>
      <div className="shoe-side">
        <section className="panel" aria-label={t.common.road.askRoad}>
          <h2>{t.common.ask.title}</h2>
          <AskRoadRows ask={ask} onPreview={setPointed} />
        </section>
        <RoundTable rounds={shoe.rounds} position={position} onSelect={select} />
        <ShoeActions shoe={shoe} canEdit={isWriter} onDelete={onDelete} />
      </div>
    </div>
  )
}
