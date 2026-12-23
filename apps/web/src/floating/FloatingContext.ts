import { createContext, use } from 'react'

/** 떠 있는 창을 여닫는다. 창은 하나만 연다. */
export interface Floating {
  isOpen: boolean
  /** 사용자가 버튼을 누른 처리 안에서 바로 불러야 한다. */
  open(): void
  close(): void
}

/** 창을 지원하지 않거나 Provider가 없는 곳에서는 아무 일도 하지 않는다. */
export const FloatingContext = createContext<Floating>({ isOpen: false, open: () => {}, close: () => {} })

export const useFloating = (): Floating => use(FloatingContext)
