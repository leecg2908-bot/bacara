import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

/** 보통 화면의 줄 높이(px). SampleRow의 글이 넘치면 그만큼 늘린다. */
const ROW_PX = 152

/**
 * 보이는 줄만 그리려면 모든 줄의 높이가 같아야 한다. 좁은 화면이나 큰 글자에서는 글이 여러 줄로 넘어가므로,
 * 가장 긴 내용을 넣은 보이지 않는 줄을 재어 그 높이에 맞춘다.
 */
export function useRowHeight(list: HTMLElement | null) {
  const sample = useRef<HTMLLIElement>(null)
  const [rowHeight, setRowHeight] = useState(ROW_PX)
  /** 화면 위로 지나간 줄 수. 소수점 아래는 보던 첫 줄이 가려진 만큼이다. */
  const passed = useRef(0)

  const measure = useEffectEvent(() => {
    passed.current = list ? Math.max(0, -list.getBoundingClientRect().top / rowHeight) : 0
    // 배치하지 않는 환경에서는 0이 나온다.
    setRowHeight(sample.current!.offsetHeight || ROW_PX)
  })
  useLayoutEffect(() => {
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure())
    observer.observe(sample.current!)
    return () => observer.disconnect()
  }, [])

  // 줄 높이가 바뀌면 같은 스크롤 자리에 전혀 다른 줄이 온다. 보던 줄이 있던 자리로 맞춘다.
  useLayoutEffect(() => {
    if (list && passed.current > 0) window.scrollBy(0, list.getBoundingClientRect().top + passed.current * rowHeight)
  }, [list, rowHeight])
  return { sample, rowHeight }
}
