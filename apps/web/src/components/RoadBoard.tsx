import { memo, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { DerivedRoadName, RoadColor, Roads, Round } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { I18n } from '../i18n/useI18n.ts'
import { keepFocus } from '../layout/keepFocus.ts'
import { BeadShape, BigRoadShape, DerivedShape, PairDots } from './marks.tsx'
import './roadBoard.css'

export type RoadKind = keyof Roads

export interface RoadBoardProps {
  kind: RoadKind
  roads: Roads
  rounds: readonly Round[]
  /** 問路에서 고른 결과가 만들 칸 */
  preview?: { row: number; col: number; color: RoadColor } | null
  /** 구슬판에서 판을 고를 수 있게 한다. 0부터 세는 판 위치를 돌려준다. */
  onSelectRound?: (index: number) => void
  selectLabel?: 'edit' | 'goTo'
  /** 강조할 판 위치 (구슬판) */
  highlight?: readonly number[]
  /** 화면의 제목 순서에 맞춘다. */
  headingLevel?: 2 | 3
  /** 한 화면에 같은 로드가 두 번 나오면 하나만 영역으로 알린다. */
  region?: boolean
}

const ROWS = 6

export const RoadBoard = memo(function RoadBoard({ kind, roads, rounds, preview, onSelectRound, selectLabel = 'edit', highlight, headingLevel = 3, region = true }: RoadBoardProps) {
  const i18n = useI18n()
  const { t } = i18n
  const { markStyle } = useSettings()
  const cells = roads[kind]
  const lastCol = Math.max(-1, preview?.col ?? -1, ...cells.map((cell) => cell.col))
  const columns = lastCol + 2
  // 긴 꼬리 뒤의 새 줄은 꼬리 끝보다 왼쪽에 찍힌다. 가장 오른쪽 열이 아니라 새 칸을 따라간다.
  const { scroller, following, onScroll, goToLatest } = useLatestColumn(columns, preview?.col ?? cells.at(-1)?.col ?? 0)
  const titleId = useId()
  const lastIndex = cells.length - 1
  const Heading = headingLevel === 2 ? 'h2' : 'h3'

  return (
    <section className={`road road-${kind}`} aria-labelledby={region ? titleId : undefined}>
      <header className="road-header">
        <Heading id={titleId}>{t.common.road[kind]}</Heading>
        {!following && (
          <button
            type="button"
            className="road-latest"
            onClick={() => {
              goToLatest()
              requestAnimationFrame(keepFocus)
            }}
          >
            <span>{t.common.road_board.latest}</span>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3.5L7.5 8L3 12.5M8.5 3.5L13 8L8.5 12.5" />
            </svg>
          </button>
        )}
      </header>
      <div className="road-scroller" data-scroller data-columns={columns} ref={scroller} onScroll={onScroll} tabIndex={onSelectRound ? undefined : 0} role="group" aria-labelledby={titleId}>
        <div className="road-content" style={{ '--columns': columns }}>
          <svg viewBox={`0 0 ${columns} ${ROWS}`} role="img" aria-label={summarize(kind, roads, rounds, i18n)}>
            {cells.map((cell, index) => (
              <g key={index} data-mark={cell.value} className={index === lastIndex ? 'mark mark-new' : 'mark'} transform={`translate(${cell.col} ${cell.row})`}>
                {renderMark(kind, roads, index, rounds, markStyle)}
              </g>
            ))}
            {preview && isDerived(kind) && (
              <g data-preview={preview.color} className="mark-preview" transform={`translate(${preview.col} ${preview.row})`}>
                <DerivedShape road={kind} color={preview.color} />
                <rect className={`stroke-${preview.color}`} x="0.04" y="0.04" width="0.92" height="0.92" rx="0.12" strokeWidth="0.08" strokeDasharray="0.2 0.12" />
              </g>
            )}
          </svg>
          {kind === 'beadPlate' && onSelectRound && <BeadButtons rounds={rounds} onSelect={onSelectRound} selectLabel={selectLabel} highlight={highlight} />}
        </div>
      </div>
    </section>
  )
})

const isDerived = (kind: RoadKind): kind is DerivedRoadName => kind !== 'beadPlate' && kind !== 'bigRoad'

function renderMark(kind: RoadKind, roads: Roads, index: number, rounds: readonly Round[], markStyle: 'latin' | 'hanzi') {
  if (kind === 'beadPlate') {
    const cell = roads.beadPlate[index]
    const round = cell && rounds[cell.sourceIndex]
    if (!cell || !round) return null
    return (
      <>
        <BeadShape winner={cell.value} markStyle={markStyle} />
        <PairDots bankerPair={round.bankerPair} playerPair={round.playerPair} />
      </>
    )
  }
  if (kind === 'bigRoad') {
    const cell = roads.bigRoad[index]
    if (!cell) return null
    return (
      <>
        <BigRoadShape cell={cell} />
        <PairDots bankerPair={cell.bankerPair} playerPair={cell.playerPair} />
      </>
    )
  }
  const cell = roads[kind][index]
  return cell ? <DerivedShape road={kind} color={cell.value} /> : null
}

function summarize(kind: RoadKind, roads: Roads, rounds: readonly Round[], { t, format }: I18n): string {
  const road = t.common.road[kind]
  const words = t.common.road_board
  if (isDerived(kind)) {
    const last = roads[kind].at(-1)
    return last ? format(words.derivedSummary, { road, count: roads[kind].length, color: t.common.color[last.value] }) : format(words.summaryEmpty, { road })
  }
  const last = rounds.at(-1)
  if (!last) return format(words.summaryEmpty, { road })
  if (last.winner === 'tie') return format(words.summaryTie, { road, count: rounds.length })
  // 타이는 연속을 끊지 않는다.
  let streak = 0
  for (const round of rounds.toReversed()) {
    if (round.winner === last.winner) streak += 1
    else if (round.winner !== 'tie') break
  }
  return format(words.summary, { road, count: rounds.length, winner: t.common.winner[last.winner], streak })
}

/** latest 열을 따라간다. 사용자가 옮겨 그 열이 보이지 않으면 따라가기를 멈춘다. */
function useLatestColumn(columns: number, latest: number) {
  const scroller = useRef<HTMLDivElement>(null)
  const [following, setFollowing] = useState(true)

  const fit = useEffectEvent(() => {
    const element = scroller.current!
    // 다음 판이 들어갈 빈 열까지 보여 준다.
    if (following) element.scrollLeft = Math.max(0, (latest + 2) * columnWidth(element, columns) - element.clientWidth)
    // 모두 보이면 다시 따라간다. 이미 맨 왼쪽이면 스크롤 이벤트가 오지 않는다.
    else setFollowing(element.scrollWidth <= element.clientWidth)
  })
  useLayoutEffect(() => fit(), [columns, latest, following])

  // 폭이 바뀌면(회전, 창 크기) 보이는 열 수가 달라지므로 다시 맞춘다.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => fit())
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  const onScroll = () => {
    const element = scroller.current!
    const width = columnWidth(element, columns)
    const { scrollLeft, clientWidth } = element
    // 소수점 폭 때문에 끝까지 가도 1px쯤 모자랄 수 있다.
    setFollowing(latest * width >= scrollLeft - 2 && (latest + 1) * width <= scrollLeft + clientWidth + 2)
  }
  return { scroller, following, onScroll, goToLatest: () => setFollowing(true) }
}

/** 넘칠 때는 내용의 폭이 열을 모두 더한 폭이다. 넘치지 않으면 옮길 곳이 없어 값이 커도 상관없다. */
const columnWidth = (element: HTMLElement, columns: number) => element.scrollWidth / columns

interface BeadButtonsProps {
  rounds: readonly Round[]
  onSelect: (index: number) => void
  selectLabel: 'edit' | 'goTo'
  highlight?: readonly number[] | undefined
}

/** 200판이어도 Tab은 한 번만 멈추고 방향키로 옮긴다. */
function BeadButtons({ rounds, onSelect, selectLabel, highlight = [] }: BeadButtonsProps) {
  const { t, format } = useI18n()
  const [chosen, setChosen] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const last = rounds.length - 1
  const current = Math.min(chosen ?? last, last)
  const template = selectLabel === 'edit' ? t.common.road_board.editRound : t.common.road_board.goToRound

  const move = (event: KeyboardEvent) => {
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -ROWS, ArrowRight: ROWS, Home: -current, End: last - current }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = current + step
    if (next < 0 || next > last) return
    setChosen(next)
    list.current?.querySelectorAll('button')[next]?.focus()
  }

  return (
    <div className="bead-buttons" ref={list} onKeyDown={move}>
      {rounds.map((round, index) => (
        <button
          key={round.id}
          type="button"
          tabIndex={index === current ? 0 : -1}
          className={highlight.includes(index) ? 'bead-button bead-highlight' : 'bead-button'}
          style={{ gridRow: (index % ROWS) + 1, gridColumn: Math.floor(index / ROWS) + 1 }}
          aria-label={format(template, { number: index + 1, winner: t.common.winner[round.winner] })}
          onClick={() => onSelect(index)}
          onFocus={() => setChosen(index)}
        />
      ))}
    </div>
  )
}
