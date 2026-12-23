import { createContext, use } from 'react'
import { navigate } from '../router.tsx'

/** 떠 있는 창을 여닫는다. 창은 하나만 연다. */
export interface Floating {
  isOpen: boolean
  /** 사용자가 버튼을 누른 처리 안에서 바로 불러야 한다. */
  open(): void
  close(): void
  /** 기록판이 있는 쪽을 앞으로 가져온다. */
  showApp(): void
}

/** 창을 지원하지 않거나 Provider가 없는 곳에서는 아무 일도 하지 않는다. */
export const FloatingContext = createContext<Floating>({ isOpen: false, open: () => {}, close: () => {}, showApp: () => {} })

export const useFloating = (): Floating => use(FloatingContext)

/** 앱을 앞으로 가져와 to를 연다. 이미 그 화면이면 뒤로 가기에 같은 화면을 쌓지 않는다. */
export function useOpenApp(): (to: string) => void {
  const { showApp } = useFloating()
  return (to) => {
    showApp()
    if (window.location.pathname + window.location.search !== to) navigate(to)
  }
}
