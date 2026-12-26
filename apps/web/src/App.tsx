import { lazy, Suspense, useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { CaptureAlerts } from './app/CaptureAlerts.tsx'
import { ErrorBoundary } from './app/ErrorBoundary.tsx'
import { useServices, useSettings } from './app/ServicesContext.ts'
import { FirstVisitDialog } from './dialogs/FirstVisitDialog.tsx'
import { features } from './features.ts'
import { AndroidFloating } from './floating/AndroidFloating.tsx'
import { FloatingProvider } from './floating/FloatingProvider.tsx'
import { useI18n } from './i18n/useI18n.ts'
import { AppShell } from './layout/AppShell.tsx'
import { ToastProvider } from './layout/Toast.tsx'
import { Link, matchRoute, savedScroll, useLocation } from './router.tsx'
import type { AboutDocument } from './screens/about/AboutScreen.tsx'
import { ScoreboardScreen } from './screens/scoreboard/ScoreboardScreen.tsx'

// 첫 화면인 기록판만 바로 싣고 나머지는 열 때 불러온다.
const ShoeListScreen = lazy(() => import('./screens/shoes/ShoeListScreen.tsx').then((module) => ({ default: module.ShoeListScreen })))
const ShoeDetailScreen = lazy(() => import('./screens/shoes/ShoeDetailScreen.tsx').then((module) => ({ default: module.ShoeDetailScreen })))
const CaptureScreen = lazy(() => import('./screens/capture/CaptureScreen.tsx').then((module) => ({ default: module.CaptureScreen })))
const SettingsScreen = lazy(() => import('./screens/settings/SettingsScreen.tsx').then((module) => ({ default: module.SettingsScreen })))
const AccountScreen = lazy(() => import('./screens/account/AccountScreen.tsx').then((module) => ({ default: module.AccountScreen })))
const AboutScreen = lazy(() => import('./screens/about/AboutScreen.tsx').then((module) => ({ default: module.AboutScreen })))
// 개발 서버에만 있다. 운영 빌드에서는 조건이 false로 바뀌어 통째로 빠진다.
const DemoScreen = import.meta.env.DEV ? lazy(() => import('./demo/DemoScreen.tsx').then((module) => ({ default: module.DemoScreen }))) : null

const ABOUT_ROUTES: Record<string, AboutDocument> = { '/about': 'guide', '/terms': 'terms', '/privacy': 'privacy' }

function screenFor(pathname: string): ReactNode {
  if (matchRoute('/', pathname)) return <ScoreboardScreen />
  if (matchRoute('/shoes', pathname)) return <ShoeListScreen />
  const detail = matchRoute('/shoes/:shoeId', pathname)
  if (detail?.shoeId) return <ShoeDetailScreen key={detail.shoeId} shoeId={detail.shoeId} />
  if (features.capture && matchRoute('/capture', pathname)) return <CaptureScreen />
  if (matchRoute('/settings', pathname)) return <SettingsScreen />
  if (features.account && matchRoute('/account', pathname)) return <AccountScreen />
  for (const [route, document] of Object.entries(ABOUT_ROUTES)) {
    if (matchRoute(route, pathname)) return <AboutScreen document={document} />
  }
  if (DemoScreen && pathname.startsWith('/demo')) return <DemoScreen />
  return <NotFound />
}

/** M-01. 공유받은 주소로 바로 들어와도 확인 전에는 쓸 수 없다. 창이 안내하는 약관·개인정보 화면만 확인 없이 읽을 수 있다. */
function FirstVisitGate({ pathname }: { pathname: string }) {
  const { onboardingAcceptedAt } = useSettings()
  if (onboardingAcceptedAt !== undefined) return null
  if (Object.keys(ABOUT_ROUTES).some((route) => matchRoute(route, pathname))) return null
  if (DemoScreen && pathname.startsWith('/demo')) return null
  return <FirstVisitDialog />
}

export function App() {
  const { pathname } = useLocation()
  const shownRef = useRef(pathname)
  return (
    <ToastProvider>
      <Floating>
        <CaptureAlerts />
        <FirstVisitGate pathname={pathname} />
        <ErrorBoundary key={pathname} fallback={<LoadError />}>
          <Suspense fallback={<Loading />}>
            <FocusOnNavigate pathname={pathname} shownRef={shownRef} />
            {screenFor(pathname)}
          </Suspense>
        </ErrorBoundary>
      </Floating>
    </ToastProvider>
  )
}

function Floating({ children }: { children: ReactNode }) {
  const { android } = useServices()
  return android ? <AndroidFloating android={android}>{children}</AndroidFloating> : <FloatingProvider>{children}</FloatingProvider>
}

/**
 * 화면을 옮기면 맨 위로(뒤로 가기면 보던 자리로) 옮기고 본문에 초점을 둔다. 화면 낭독기가 바뀐 것을 알 수 있다.
 * 화면과 같은 Suspense 안에 두어, 처음 여는 화면은 다 불러온 뒤에 옮긴다.
 */
function FocusOnNavigate({ pathname, shownRef }: { pathname: string; shownRef: RefObject<string> }) {
  useEffect(() => {
    if (shownRef.current === pathname) return
    shownRef.current = pathname
    // 상세에서 키보드로 지우면 목록으로 오면서 되돌리기에 초점을 둔다.
    if (!document.activeElement?.closest('.toast')) document.getElementById('content')?.focus({ preventScroll: true })
    return scrollWhenLong(savedScroll())
  }, [pathname, shownRef])
  return null
}

/** 저장소에서 읽어 그리는 화면은 잠시 뒤에야 길어진다. 그 자리가 생기거나 사용자가 움직일 때까지 다시 맞춘다. */
function scrollWhenLong(top: number): (() => void) | undefined {
  window.scrollTo(0, top)
  if (top === 0 || typeof ResizeObserver === 'undefined') return undefined
  const stopper = new AbortController()
  const observer = new ResizeObserver(() => {
    window.scrollTo(0, top)
    if (window.scrollY >= top - 1) stopper.abort()
  })
  stopper.signal.addEventListener('abort', () => observer.disconnect())
  for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, () => stopper.abort(), { signal: stopper.signal, passive: true })
  observer.observe(document.body)
  return () => stopper.abort()
}

function Loading() {
  const { t } = useI18n()
  return (
    <AppShell title={t.common.loading}>
      <p className="muted">{t.common.loading}</p>
    </AppShell>
  )
}

function LoadError() {
  const { t } = useI18n()
  return (
    <AppShell title={t.common.loadError} records>
      <p>
        <button type="button" className="button button-primary" onClick={() => window.location.reload()}>
          {t.common.reload}
        </button>
      </p>
    </AppShell>
  )
}

function NotFound() {
  const { t } = useI18n()
  return (
    <AppShell title={t.common.notFound.title}>
      <p>
        <Link to="/" className="button button-primary">
          {t.common.notFound.back}
        </Link>
      </p>
    </AppShell>
  )
}
