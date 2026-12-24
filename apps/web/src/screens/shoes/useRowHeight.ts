import { useLayoutEffect, useRef, useState } from 'react'

/** 보통 화면의 줄 높이(px). SampleRow의 글이 넘치면 그만큼 늘린다. */
const ROW_PX = 152

/**
 * 보이는 줄만 그리려면 모든 줄의 높이가 같아야 한다. 좁은 화면이나 큰 글자에서는 글이 여러 줄로 넘어가므로,
 * 가장 긴 내용을 넣은 보이지 않는 줄을 재어 그 높이에 맞춘다.
 */
export function useRowHeight() {
  const sample = useRef<HTMLLIElement>(null)
  const [rowHeight, setRowHeight] = useState(ROW_PX)
  useLayoutEffect(() => {
    const element = sample.current
    if (!element) return
    // 배치하지 않는 환경에서는 0이 나온다.
    const measure = () => setRowHeight(element.offsetHeight || ROW_PX)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { sample, rowHeight }
}
