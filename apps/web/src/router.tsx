// 화면이 8개뿐이라 라우터 라이브러리 대신 History API를 직접 쓴다.
import { useSyncExternalStore } from 'react'
import type { ComponentProps, MouseEvent } from 'react'

const CHANGED = 'app:navigate'

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener(CHANGED, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(CHANGED, listener)
  }
}

export function useLocation(): { pathname: string; search: string } {
  const pathname = useSyncExternalStore(subscribe, () => window.location.pathname)
  const search = useSyncExternalStore(subscribe, () => window.location.search)
  return { pathname, search }
}

interface PageState {
  /** 앱 안에서 이동했다는 표시. 바로 접속한 화면에는 없다. */
  fromApp?: boolean
  /** 다른 화면으로 떠날 때의 스크롤 위치. 뒤로 가기로 돌아왔을 때만 있다. */
  scroll?: number
}
const pageState = () => window.history.state as PageState | null

export function navigate(to: string, { replace = false } = {}): void {
  const { history, location } = window
  if (replace || to === location.pathname + location.search) {
    const isSameScreen = new URL(to, location.href).pathname === location.pathname
    // 보던 자리는 앞 화면의 것이라 다른 화면에 물려주지 않는다.
    history.replaceState(isSameScreen ? history.state : { fromApp: pageState()?.fromApp }, '', to)
  } else {
    history.replaceState({ ...pageState(), scroll: window.scrollY } satisfies PageState, '')
    history.pushState({ fromApp: true } satisfies PageState, '', to)
  }
  window.dispatchEvent(new Event(CHANGED))
}

/** 이 화면을 떠날 때 보던 자리. 새로 연 화면이면 맨 위다. */
export const savedScroll = (): number => pageState()?.scroll ?? 0

/** 이전 화면으로 간다. 바로 접속했으면 앱 밖으로 나가지 않고 기록판으로 간다. */
export function goBack(): void {
  if (pageState()?.fromApp) window.history.back()
  else navigate('/', { replace: true })
}

/** '/shoes/:shoeId' 모양과 비교해 매개변수를 돌려준다. 맞지 않으면 null. */
export function matchRoute(pattern: string, pathname: string): Record<string, string> | null {
  const expected = pattern.split('/').filter(Boolean)
  const actual = pathname.split('/').filter(Boolean)
  if (expected.length !== actual.length) return null
  const params: Record<string, string> = {}
  for (const [index, part] of expected.entries()) {
    const value = actual[index] ?? ''
    if (!part.startsWith(':')) {
      if (part !== value) return null
      continue
    }
    try {
      params[part.slice(1)] = decodeURIComponent(value)
    } catch {
      return null
    }
  }
  return params
}

export function Link({ to, onClick, ...props }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  const { pathname } = useLocation()
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    const newWindow = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0
    if (event.defaultPrevented || newWindow) return
    event.preventDefault()
    navigate(to)
  }
  return <a href={to} aria-current={pathname === to ? 'page' : undefined} onClick={handleClick} {...props} />
}
