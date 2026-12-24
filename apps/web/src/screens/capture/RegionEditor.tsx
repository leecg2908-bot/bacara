import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { PanelPart, Region, ScreenProfile } from '@scoreboard/vision'
import { useCapture, useReadable, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { CORNERS, ROWS, WHOLE, contains, edgesIn, gridPath, handlePoint, moveHandle, viewAround } from './regionGeometry.ts'
import type { Handle, Size } from './regionGeometry.ts'
import { RegionPad } from './RegionPad.tsx'
import { ScreenView } from './ScreenView.tsx'

const ARROWS: Partial<Record<string, readonly [x: number, y: number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** 공유한 화면에서 로드 판의 위치를 맞춘다. 바꿀 때마다 새 위치로 다시 읽는다. */
export function RegionEditor() {
  const { t } = useI18n()
  const words = t.capture.place
  const { capture, profiles } = useServices()
  const { region, sourceSize, profileId } = useCapture()
  const profile = useReadable(profiles).find(({ id }) => id === profileId)
  const [isDragging, setDragging] = useState(false)
  const { view, isZoomed, toggle, center } = useView(isDragging)
  const [handle, setHandle] = useState<Handle>('topLeft')
  const [search, setSearch] = useState<'busy' | 'found' | 'missed' | null>(null)
  const placed = region && sourceSize && profile ? { region, source: sourceSize, profile } : null

  const auto = useRef<HTMLButtonElement>(null)
  // 찾는 동안 막힌 버튼은 초점을 잃는다. 다시 누를 수 있게 되면 돌려준다.
  useEffect(() => {
    if ((search === 'found' || search === 'missed') && document.activeElement === document.body) auto.current?.focus()
  }, [search])

  const locate = async () => {
    setSearch('busy')
    const found = await capture.locate()
    // 찾는 사이에 직접 옮겼으면 그 자리를 그대로 둔다.
    setSearch((now) => (now !== 'busy' ? now : found ? 'found' : 'missed'))
    if (found) center()
  }
  const move = (next: Region) => {
    capture.setRegion(next)
    // 직접 옮긴 뒤에는 찾아서 맞춘 자리가 아니다.
    setSearch(null)
  }

  return (
    <div className="region-editor">
      <div className="region-tools">
        {placed && (
          <>
            <button type="button" className="button" ref={auto} disabled={search === 'busy'} onClick={() => void locate()}>
              {words.auto}
            </button>
            <button type="button" className="button" onClick={toggle}>
              {isZoomed ? words.zoomOut : words.zoomIn}
            </button>
          </>
        )}
      </div>
      {/* 미리보기는 옮기는 동안 높이가 바뀔 수 있다. 누르던 버튼이 밀리지 않게 그 위에 둔다. */}
      <div className="region-pad-space">
        {placed && (
          <RegionPad handle={handle} point={handlePoint(placed.region, handle, placed.source)} onMove={(by) => move(moveHandle(placed.region, handle, by, placed.source))} />
        )}
      </div>
      <ScreenView view={view} label={t.capture.preview}>
        {placed && <RegionFrame {...placed} view={view} selected={handle} onSelect={setHandle} onChange={move} onDrag={setDragging} />}
      </ScreenView>
      <p role="status" className="muted region-status">
        {!placed || search === 'busy' ? words.searching : search === 'found' ? words.found : search === 'missed' ? words.notFound : ''}
      </p>
    </div>
  )
}

/** 보이는 범위. 끄는 동안 움직이면 손잡이가 포인터에서 벗어나므로 놓은 뒤에만 다시 잡는다. */
function useView(isDragging: boolean) {
  const { capture } = useServices()
  const { region, sourceSize, board, candidates } = useCapture()
  const [isZoomed, setZoomed] = useState<boolean | null>(null)
  const [close, setClose] = useState<Region | null>(null)
  // 처음 읽은 결과가 정상이면 자리가 거의 맞은 것이라 크게 보여 준다. 그 뒤에는 누를 때만 바꾼다.
  if (isZoomed === null && region && board) setZoomed(candidates.length > 0)
  if (isZoomed && region && sourceSize && !isDragging && !(close && contains(close, region))) setClose(viewAround(region, sourceSize))

  const center = () => {
    const now = capture.getSnapshot()
    if (now.region && now.sourceSize) setClose(viewAround(now.region, now.sourceSize))
  }
  return {
    view: isZoomed && region && close ? close : WHOLE,
    isZoomed: isZoomed === true,
    toggle: () => {
      setZoomed(!isZoomed)
      center()
    },
    center,
  }
}

interface RegionFrameProps {
  region: Region
  source: Size
  profile: ScreenProfile
  view: Region
  /** 화살표 버튼으로 옮길 손잡이 */
  selected: Handle
  onSelect: (handle: Handle) => void
  onChange: (region: Region) => void
  onDrag: (isDragging: boolean) => void
}

interface Drag {
  handle: Handle
  pointerId: number
  /** 누른 자리와 그때의 영역. 손잡이가 포인터로 튀지 않게 여기서 움직인 거리만큼만 옮긴다. */
  x: number
  y: number
  region: Region
  /** 미리보기의 1px이 공유 화면의 몇 화소인지 */
  scale: number
}

function RegionFrame({ region, source, profile, view, selected, onSelect, onChange, onDrag }: RegionFrameProps) {
  const { t, format } = useI18n()
  const { android } = useServices()
  const words = t.capture.place
  const [drag, setDrag] = useState<Drag | null>(null)
  const keysId = useId()
  const edges = edgesIn(view, region)

  const grab = (event: PointerEvent<HTMLButtonElement>, handle: Handle) => {
    const width = event.currentTarget.parentElement?.getBoundingClientRect().width
    if (drag || event.button !== 0 || !width) return
    event.currentTarget.setPointerCapture(event.pointerId)
    // 사파리는 마우스로 누른 버튼에 초점을 주지 않아 onFocus가 오지 않는다.
    onSelect(handle)
    setDrag({ handle, pointerId: event.pointerId, x: event.clientX, y: event.clientY, region, scale: (view.width * source.width) / width })
    onDrag(true)
  }
  const pull = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    onChange(moveHandle(drag.region, drag.handle, { x: (event.clientX - drag.x) * drag.scale, y: (event.clientY - drag.y) * drag.scale }, source))
  }
  const release = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    // 같은 까닭으로 여기서 초점을 준다. 누를 때 주면 브라우저가 이어서 다른 곳으로 옮긴다.
    event.currentTarget.focus({ preventScroll: true })
    setDrag(null)
    onDrag(false)
  }
  const nudge = (event: KeyboardEvent, handle: Handle) => {
    const arrow = ARROWS[event.key]
    if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const distance = event.shiftKey ? 10 : 1
    onChange(moveHandle(region, handle, { x: arrow[0] * distance, y: arrow[1] * distance }, source))
  }

  return (
    <div
      className="region-frame"
      style={{ '--left': `${edges.left}%`, '--top': `${edges.top}%`, '--right': `${edges.right}%`, '--bottom': `${edges.bottom}%` }}
    >
      <PanelGrid profile={profile} />
      {/* 안내는 옆 칸에 글로 있으므로 여기서는 손잡이의 설명으로만 쓴다. */}
      <p id={keysId} hidden>
        {android ? t.android.place.keys : words.keys}
      </p>
      {(['move', ...CORNERS] as const).map((handle) => (
        <button
          key={handle}
          type="button"
          className="region-handle"
          data-handle={handle}
          aria-label={format(words.position, { handle: words[handle], ...handlePoint(region, handle, source) })}
          aria-describedby={keysId}
          aria-pressed={handle === selected}
          onFocus={() => onSelect(handle)}
          onPointerDown={(event) => grab(event, handle)}
          onPointerMove={pull}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={(event) => nudge(event, handle)}
        />
      ))}
      {CORNERS.map((corner) => (
        <svg key={corner} className="region-corner" data-corner={corner} data-selected={corner === selected || undefined} viewBox="0 0 20 20" aria-hidden="true">
          <path className="region-under" d="M2.5 20V2.5H20" />
          <path className="region-line" d="M2.5 20V2.5H20" />
        </svg>
      ))}
    </div>
  )
}

/** 로드 판에서 읽는 칸의 경계. 화면의 칸과 겹치면 위치가 맞은 것이다. */
function PanelGrid({ profile }: { profile: ScreenProfile }) {
  const { panelSize, parts } = profile
  const columns: Partial<Record<PanelPart, number>> = { main: profile.columns, eye: profile.derivedColumns, small: profile.derivedColumns, cockroach: profile.derivedColumns }
  return (
    <svg className="region-grid" viewBox={`0 0 ${panelSize.width} ${panelSize.height}`} preserveAspectRatio="none" aria-hidden="true">
      <Lines path={gridPath(WHOLE, { columns: 1, rows: 1 }, panelSize)} />
      {(Object.keys(parts) as PanelPart[]).map((name) => {
        const area = parts[name]
        const count = columns[name]
        return (
          area && (
            <g key={name} data-part={name}>
              {count && <Lines path={gridPath(area, { columns: count, rows: ROWS }, panelSize)} cell={(area.width * panelSize.width) / count} />}
              <Lines path={gridPath(area, { columns: 1, rows: 1 }, panelSize)} />
            </g>
          )
        )
      })}
    </svg>
  )
}

/** 칸 사이의 선은 칸 크기에 맞춰 가늘어진다. 굵기가 그대로면 작게 볼 때 로드를 덮는다. */
function Lines({ path, cell }: { path: string; cell?: number }) {
  return (
    <g className={cell ? 'region-cells' : undefined} style={cell ? { '--cell': cell } : undefined}>
      <path className="region-under" d={path} />
      <path className="region-line" d={path} />
    </g>
  )
}
