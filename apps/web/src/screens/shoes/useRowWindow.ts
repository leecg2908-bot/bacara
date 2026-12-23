import { useCallback, useSyncExternalStore } from 'react'

const OVERSCAN = 3

function subscribe(listener: () => void) {
  window.addEventListener('scroll', listener, { passive: true })
  window.addEventListener('resize', listener)
  return () => {
    window.removeEventListener('scroll', listener)
    window.removeEventListener('resize', listener)
  }
}

/** 높이가 같은 줄 중에서 창에 보이는 구간 [start, end). 문서 스크롤을 기준으로 한다. */
export function useRowWindow(list: HTMLElement | null, count: number, rowHeight: number) {
  // 위쪽에 알림이 생겨 목록 위치가 달라져도 그릴 때마다 다시 잰다. 문자열이라 같으면 다시 그리지 않는다.
  const measure = useCallback(() => {
    if (!list) return '0:0'
    const { top } = list.getBoundingClientRect()
    const end = Math.max(0, Math.min(count, Math.ceil((window.innerHeight - top) / rowHeight) + OVERSCAN))
    const start = Math.min(end, Math.max(0, Math.floor(-top / rowHeight) - OVERSCAN))
    return `${start}:${end}`
  }, [list, count, rowHeight])
  const [start = 0, end = 0] = useSyncExternalStore(subscribe, measure).split(':').map(Number)
  return { start, end }
}
