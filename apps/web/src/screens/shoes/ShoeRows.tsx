import { useCallback, useLayoutEffect, useState } from 'react'
import type { Shoe } from '@scoreboard/core'
import { useI18n } from '../../i18n/useI18n.ts'
import { SampleRow, ShoeRow } from './ShoeRow.tsx'
import { useRowHeight } from './useRowHeight.ts'
import { useRowWindow } from './useRowWindow.ts'

interface ShoeRowsProps {
  shoes: readonly Shoe[]
  canDelete: boolean
  onDelete: (shoe: Shoe, isKeyboard: boolean) => void
  /** 초점을 옮길 슈. 옮긴 뒤 onFocused를 부른다. */
  focusId: string | null
  onFocused: () => void
}

export function ShoeRows({ shoes, canDelete, onDelete, focusId, onFocused }: ShoeRowsProps) {
  const { t } = useI18n()
  const [list, setList] = useState<HTMLUListElement | null>(null)
  const { sample, rowHeight } = useRowHeight(list)
  const { start, end } = useRowWindow(list, shoes.length, rowHeight)
  const [held, setHeld] = useState<string | null>(null)

  // 초점이 있거나 옮길 줄은 화면 밖이어도 그린다. 앞뒤 줄도 있어야 Tab 순서가 이어진다.
  const rendered = new Set<number>()
  for (let index = start; index < end; index++) rendered.add(index)
  for (const id of [held, focusId]) {
    const at = shoes.findIndex((shoe) => shoe.id === id)
    if (at < 0) continue
    for (const index of [at - 1, at, at + 1]) if (index >= 0 && index < shoes.length) rendered.add(index)
  }

  useLayoutEffect(() => {
    if (!focusId) return
    const link = list?.querySelector<HTMLElement>(`[data-shoe="${CSS_ESCAPE(focusId)}"] a`)
    if (!link) return
    link.focus()
    onFocused()
  })

  const hold = useCallback((id: string) => setHeld(id), [])

  return (
    <ul
      className="shoe-rows"
      ref={setList}
      aria-label={t.shoes.list.label}
      style={{ height: shoes.length * rowHeight }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null)
      }}
    >
      {[...rendered]
        .sort((a, b) => a - b)
        .map((index) => {
          const shoe = shoes[index]!
          return <ShoeRow key={shoe.id} shoe={shoe} index={index} total={shoes.length} height={rowHeight} canDelete={canDelete} onDelete={onDelete} onFocus={hold} />
        })}
      <SampleRow ref={sample} isRecording={shoes.some((shoe) => shoe.status === 'active')} isConflict={shoes.some((shoe) => shoe.conflictOf !== undefined)} />
    </ul>
  )
}

/** 저장 형식이 ID를 UUID로 제한하지만 따옴표가 선택자를 깨지 않게 막는다. */
const CSS_ESCAPE = (value: string) => value.replace(/["\\]/g, '\\$&')
