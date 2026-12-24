import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Shoe } from '@scoreboard/core'
import { useDevice, useRecorder } from '../../app/ServicesContext.ts'
import { features } from '../../features.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { Link, navigate, useLocation } from '../../router.tsx'
import type { ShoeStore } from '../../state/types.ts'
import { listWithRecorded } from '../../state/withRecorded.ts'
import { inRange, readRange, writeRange } from './dateRange.ts'
import type { DateRange } from './dateRange.ts'
import { LoadFailure } from './LoadFailure.tsx'
import { ShoeRows } from './ShoeRows.tsx'
import { SyncBar } from './SyncBar.tsx'
import { useDeleteShoe } from './useDeleteShoe.ts'
import { useStored } from './useStored.ts'
import './shoeList.css'

const NO_SHOES: readonly Shoe[] = []
const readList = (shoes: ShoeStore) => shoes.list()

export function ShoeListScreen() {
  const { t } = useI18n()
  return (
    <AppShell title={t.shoes.title} records>
      {features.account && <SyncBar />}
      <ShoeList />
    </AppShell>
  )
}

function ShoeList() {
  const { t } = useI18n()
  const { isWriter } = useDevice()
  const { pathname, search } = useLocation()
  const { result, failed, retry } = useStored(readList)
  const { shoe: recording, isOvertaken } = useRecorder()
  const listed = useMemo(() => (result ? listWithRecorded(result.data, recording, isOvertaken) : NO_SHOES), [result, recording, isOvertaken])
  const deleteShoe = useDeleteShoe()
  /** 지우라고 눌렀지만 아직 목록에 남아 있는 슈 */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  // 목록에서 빠지면 잊는다. 계속 기억하면 다른 기기가 고쳐 되살아난 슈까지 숨긴다.
  const waiting = [...hidden].filter((id) => listed.some((shoe) => shoe.id === id))
  if (waiting.length < hidden.size) setHidden(new Set(waiting))
  const [actionFailed, setActionFailed] = useState(false)
  /** 초점을 옮길 곳. 슈 ID이거나, 남은 줄이 없으면 'empty' */
  const [focus, setFocus] = useState<string | null>(null)
  const fromInput = useRef<HTMLInputElement>(null)
  const emptyTarget = useRef<HTMLAnchorElement & HTMLParagraphElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])

  const range = readRange(search)
  const all = listed.filter((shoe) => !hidden.has(shoe.id))
  const shoes = all.filter((shoe) => inRange(shoe.startedAt, range))
  const filtered = Boolean(range.from || range.to)
  const setRange = (next: DateRange) => navigate(pathname + writeRange(search, next), { replace: true })

  useLayoutEffect(() => {
    if (focus !== 'empty' || !emptyTarget.current) return
    emptyTarget.current.focus()
    setFocus(null)
  }, [focus, all.length, shoes.length])

  // ShoeRow가 다시 그려지지 않게 삭제 함수는 고정하고 지금의 목록은 ref로 읽는다.
  const visible = useRef(shoes)
  useLayoutEffect(() => {
    visible.current = shoes
  })

  const remove = useCallback(
    (shoe: Shoe, isKeyboard: boolean) => {
      const at = visible.current.findIndex((item) => item.id === shoe.id)
      const nearby = () => {
        const others = visible.current.filter((item) => item.id !== shoe.id)
        return (others[at] ?? others.at(-1))?.id ?? 'empty'
      }
      const focusHere = (id: string) => {
        if (mounted.current) setFocus(id)
        else document.getElementById('content')?.focus()
      }
      const unhide = () =>
        setHidden((ids) => {
          const next = new Set(ids)
          next.delete(shoe.id)
          return next
        })
      // 저장을 기다리지 않고 바로 뺀다.
      setHidden((ids) => new Set(ids).add(shoe.id))
      if (!isKeyboard) setFocus(nearby())
      setActionFailed(false)
      void deleteShoe(shoe, {
        onRestored: () => {
          unhide()
          focusHere(shoe.id)
        },
        onLeave: isKeyboard ? () => focusHere(nearby()) : undefined,
      }).catch(() => {
        unhide()
        setActionFailed(true)
        setFocus(shoe.id)
      })
    },
    [deleteShoe],
  )
  const focused = useCallback(() => setFocus(null), [])

  if (!result) return failed ? <LoadFailure onRetry={retry} /> : <p className="muted">{t.common.loading}</p>

  return (
    <div className="shoe-list">
      {failed && <LoadFailure onRetry={retry} />}
      {actionFailed && (
        <p className="shoe-error" role="alert">
          {t.shoes.actionError}
        </p>
      )}
      {(all.length > 0 || filtered) && (
        <fieldset className="date-filter">
          <legend className="visually-hidden">{t.shoes.filter.label}</legend>
          <label>
            {t.shoes.filter.from}
            <input ref={fromInput} type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} />
          </label>
          <label>
            {t.shoes.filter.to}
            <input type="date" value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} />
          </label>
          {filtered && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setRange({ from: '', to: '' })
                // 누른 버튼이 사라진다.
                fromInput.current?.focus()
              }}
            >
              {t.shoes.filter.clear}
            </button>
          )}
        </fieldset>
      )}
      {all.length === 0 ? (
        <div className="shoe-empty panel">
          <p>{t.shoes.list.empty}</p>
          <Link to="/" className="button button-primary" ref={emptyTarget}>
            {t.shoes.list.start}
          </Link>
        </div>
      ) : shoes.length === 0 ? (
        <p className="shoe-empty panel" tabIndex={-1} ref={emptyTarget}>
          {t.shoes.list.noMatch}
        </p>
      ) : (
        <ShoeRows shoes={shoes} canDelete={isWriter} onDelete={remove} focusId={focus} onFocused={focused} />
      )}
    </div>
  )
}
