import { useEffect } from 'react'
import type { RefObject } from 'react'
import { useServices } from '../app/ServicesContext.ts'

/** 누른 버튼이 사라지거나 막혀 초점을 잃었으면 본문에 둔다. 키보드로 쓸 때 맨 위부터 다시 시작하지 않게 한다. */
export function keepFocus(): void {
  if (document.activeElement === document.body) document.getElementById('content')?.focus({ preventScroll: true })
}

/** 누른 버튼이 일하는 동안 막히면 초점을 잃는다. 다시 누를 수 있게 되면 돌려주고, 사라졌으면 본문에 둔다. */
export function returnFocus(pressed: Element | null) {
  // 버튼은 다음 그리기에서야 풀린다. 그사이 다른 곳으로 옮긴 초점은 건드리지 않는다.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body && pressed instanceof HTMLElement) pressed.focus()
      keepFocus()
    }),
  )
}

/** 자동 인식의 상태가 바뀌어 초점이 있던 버튼이 사라질 때만 본문으로 옮긴다. */
export function useKeepFocus(areaRef: RefObject<HTMLElement | null>) {
  const { capture } = useServices()
  useEffect(
    () =>
      capture.subscribe(() => {
        // 다시 그리기 전이라 초점이 아직 남아 있다.
        if (areaRef.current?.contains(document.activeElement)) requestAnimationFrame(keepFocus)
      }),
    [capture, areaRef],
  )
}
