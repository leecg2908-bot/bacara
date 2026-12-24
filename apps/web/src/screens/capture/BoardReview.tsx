import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { MIN_CONFIDENCE } from '@scoreboard/vision'
import type { BoardCell, PairPosition, ScreenProfile } from '@scoreboard/vision'
import { useCapture, useReadable, useServices, useSettings } from '../../app/ServicesContext.ts'
import { BeadShape } from '../../components/marks.tsx'
import '../../components/roadBoard.css'
import { useI18n } from '../../i18n/useI18n.ts'
import { CellDialog } from './CellDialog.tsx'
import { ROWS, partOf } from './regionGeometry.ts'
import { ScreenView } from './ScreenView.tsx'
import './boardReview.css'

type Place = Pick<BoardCell, 'col' | 'row'>

const LEAST_COLUMNS = 12
/** 쓴 열 오른쪽에 더 보여 주는 열. 빠뜨린 판을 넣을 수 있어야 한다. */
const SPARE_COLUMNS = 2
/** 이보다 많이 못 읽었으면 하나씩 고치기보다 위치를 다시 맞출 때다. */
const LISTED = 12

const PAIR_SPOTS: Record<PairPosition, { cx: number; cy: number }> = { 'top-left': { cx: 0.19, cy: 0.19 }, 'bottom-right': { cx: 0.81, cy: 0.81 } }

const indexOf = ({ col, row }: Place) => col * ROWS + row
const isUnsure = ({ confidence }: Pick<BoardCell, 'confidence'>) => confidence < MIN_CONFIDENCE

/** 공유한 화면의 대로 위에 읽은 결과를 겹쳐 보여 주고 틀린 칸을 고치게 한다. */
export function BoardReview() {
  const { t, format } = useI18n()
  const words = t.capture.check
  const { capture, profiles } = useServices()
  const { region, profileId, board, problem } = useCapture()
  const profile = useReadable(profiles).find(({ id }) => id === profileId)
  const [isOverlaid, setOverlaid] = useState(true)
  const [chosen, setChosen] = useState<Place | null>(null)
  const [editing, setEditing] = useState<Place | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const main = profile?.parts.main
  if (!region || !profile || !main) return null

  const cells = board?.cells ?? []
  const byIndex = new Map(cells.map((cell) => [indexOf(cell), cell]))
  const covered = (board?.covered ?? []).filter(isUnsure)
  // 가려진 빈칸도 눌러서 빈칸이라고 확인해야 자동 기록이 멈추지 않는다.
  // 화면이 어두워지거나 큰 창이 지나갈 때처럼 한꺼번에 가려지면 하나씩 확인할 수 없으므로 아래의 안내만 보인다.
  const hidden = covered.length > LISTED ? [] : covered
  const unsure = [...cells.filter(isUnsure), ...hidden].sort((a, b) => indexOf(a) - indexOf(b))
  const unsureAt = new Set(unsure.map(indexOf))
  const used = Math.max(0, ...[...cells, ...hidden].map((cell) => cell.col + 1))
  // 고친 칸은 빈칸이 되어도 남겨 두어 초점을 돌려받게 한다.
  const columns = Math.min(profile.columns, Math.max(LEAST_COLUMNS, used + SPARE_COLUMNS, (chosen?.col ?? 0) + 1))
  const start = chosen ?? unsure[0] ?? cells.at(-1) ?? { col: 0, row: 0 }
  const current: Place = { col: Math.min(start.col, columns - 1), row: start.row }

  const labelOf = (place: Place, template: string) => {
    const cell = byIndex.get(indexOf(place))
    const values = cell && [t.common.winner[cell.winner], cell.tieMark && words.tieMark, cell.bankerPair && t.common.pair.banker, cell.playerPair && t.common.pair.player]
    return format(template, { col: place.col + 1, row: place.row + 1, value: values?.filter(Boolean).join(', ') ?? words.emptyCell })
  }
  const hasNoUnsure = board !== undefined && unsure.length === 0
  // 어느 칸인지 몰라도 화면 전체의 값이 낮으면 가려진 것으로 본다.
  const isCovered = covered.length > 0 || (hasNoUnsure && board.minConfidence < MIN_CONFIDENCE)
  // 읽은 값이 맞지 않는 이유와 할 일은 옆 칸이 알린다.
  const isMisread = problem === 'unreadable' || problem === 'no-match' || problem === 'too-small'
  const isClear = hasNoUnsure && !isCovered && !isMisread
  const focusCell = (place: Place) => grid.current?.querySelectorAll('button')[indexOf(place)]?.focus()

  const move = (event: KeyboardEvent) => {
    const { col, row } = current
    const next = {
      ArrowUp: { col, row: row - 1 },
      ArrowDown: { col, row: row + 1 },
      ArrowLeft: { col: col - 1, row },
      ArrowRight: { col: col + 1, row },
      Home: { col: 0, row },
      End: { col: columns - 1, row },
    }[event.key]
    if (!next) return
    event.preventDefault()
    if (next.col >= 0 && next.col < columns && next.row >= 0 && next.row < ROWS) focusCell(next)
  }
  const edit = (place: Place) => {
    setChosen(place)
    setEditing(place)
  }
  const close = () => {
    setEditing(null)
    // 목록에서 고친 칸은 목록에서 사라져 초점을 돌려줄 곳이 없다. 고친 칸으로 보낸다.
    requestAnimationFrame(() => {
      if (editing && document.activeElement === document.body) focusCell(editing)
    })
  }

  return (
    <div className="board-review">
      <div className="review-tools">
        <div className="choices">
          <label>
            <input type="checkbox" checked={isOverlaid} onChange={(event) => setOverlaid(event.target.checked)} />
            {words.overlay}
          </label>
        </div>
        <button type="button" className="button" onClick={() => capture.adjustRegion()}>
          {words.adjust}
        </button>
      </div>

      <div className="review-scroller">
        {/* 28px이면 360px 화면에서 열두 칸에 딱 끊겨 옆에 더 있는 줄 모른다. */}
        <div className="review-content" style={{ '--columns': columns, '--narrowest': columns > LEAST_COLUMNS ? '29px' : '28px' }}>
          <ScreenView view={partOf(region, { ...main, width: (main.width * columns) / profile.columns })} label={t.capture.preview}>
            {/* Tab은 한 번만 멈추고 방향키로 옮긴다. */}
            <div className={isOverlaid ? 'review-cells review-overlaid' : 'review-cells'} role="group" aria-label={words.grid} ref={grid} onKeyDown={move}>
              {Array.from({ length: columns * ROWS }, (_, index) => {
                const place = { col: Math.floor(index / ROWS), row: index % ROWS }
                const cell = byIndex.get(index)
                const warns = unsureAt.has(index)
                return (
                  <button
                    key={index}
                    type="button"
                    tabIndex={index === indexOf(current) ? 0 : -1}
                    data-unsure={warns || undefined}
                    aria-label={labelOf(place, warns ? words.cellUnsure : words.cell)}
                    onClick={() => edit(place)}
                    onFocus={() => setChosen(place)}
                  >
                    <svg viewBox="0 0 1 1" aria-hidden="true">
                      {isOverlaid && cell && <ReadMarks cell={cell} pairMarks={profile.pairMarks} />}
                      {warns && (
                        <g className="review-alert">
                          <circle cx="0.84" cy="0.16" r="0.16" />
                          <path d="M0.84 0.07V0.17M0.84 0.245V0.25" />
                        </g>
                      )}
                    </svg>
                  </button>
                )
              })}
            </div>
          </ScreenView>
        </div>
      </div>

      {unsure.length > 0 && (
        <div className="alert alert-warn">
          <strong>{format(words.unsure, { count: unsure.length })}</strong>
          <ul className="review-unsure">
            {unsure.slice(0, LISTED).map((cell) => (
              <li key={indexOf(cell)}>
                <button type="button" className="button" onClick={() => edit(cell)}>
                  {labelOf(cell, words.cell)}
                </button>
              </li>
            ))}
            {unsure.length > LISTED && <li>{format(words.more, { count: unsure.length - LISTED })}</li>}
          </ul>
        </div>
      )}
      {isCovered && <p className="muted">{words.covered}</p>}
      {isClear && <p className="muted">{words.allClear}</p>}
      {editing && <CellDialog {...editing} cell={byIndex.get(indexOf(editing))} onClose={close} />}
    </div>
  )
}

/** 원래 동그라미와 비교할 수 있게 그 안쪽과 귀퉁이에만 그린다. */
function ReadMarks({ cell, pairMarks }: { cell: BoardCell; pairMarks: ScreenProfile['pairMarks'] }) {
  const { markStyle } = useSettings()
  return (
    <g className="review-marks">
      <g transform="translate(0.23 0.23) scale(0.54)">
        <BeadShape winner={cell.winner} markStyle={markStyle} />
      </g>
      {cell.tieMark && <path className="fill-tie" d="M0.03 0.66V0.97H0.34Z" />}
      {pairMarks && cell.bankerPair && <circle className="stroke-banker" {...PAIR_SPOTS[pairMarks.banker]} r="0.15" />}
      {pairMarks && cell.playerPair && <circle className="stroke-player" {...PAIR_SPOTS[pairMarks.player]} r="0.15" />}
    </g>
  )
}
