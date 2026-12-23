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

/** 앱 안에서 이동했다는 표시. 바로 접속한 화면에는 없다. */
const cameFromApp = () => (window.history.state as { fromApp?: boolean } | null)?.fromApp === true

export function navigate(to: string, { replace = false } = {}): void {
  if (replace) window.history.replaceState(window.history.state, '', to)
  else window.history.pushState({ fromApp: true }, '', to)
  window.dispatchEvent(new Event(CHANGED))
}

/** 이전 화면으로 간다. 바로 접속했으면 앱 밖으로 나가지 않고 기록판으로 간다. */
export function goBack(): void {
  if (cameFromApp()) window.history.back()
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
