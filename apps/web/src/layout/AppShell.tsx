import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import { Link } from '../router.tsx'
import { CaptureNotice, SaveErrorAlert, UpdateNotice, WriterBanner } from './Alerts.tsx'
import { keepFocus } from './keepFocus.ts'
import './appShell.css'

interface AppShellProps {
  title: string
  /** board는 휴대폰에서 아래쪽을 입력 패널에 내주고 메뉴를 위쪽 버튼으로 옮긴다. */
  variant?: 'page' | 'board'
  /** 슈 기록을 다루는 화면. 저장 실패와 읽기 전용을 알린다. */
  records?: boolean
  /** 제목 자리에 함께 놓는 상태 */
  status?: ReactNode
  children: ReactNode
}

export function AppShell({ title, variant = 'page', records = false, status, children }: AppShellProps) {
  const { t, locale } = useI18n()
  useEffect(() => {
    document.title = `${title} · ${t.common.appName}`
    document.documentElement.lang = locale
  }, [title, t, locale])

  return (
    <div className={`shell shell-${variant}`}>
      <a
        className="skip-link"
        href="#content"
        onClick={(event) => {
          // 주소에 #content가 남으면 이전 화면으로 돌아가는 표시가 지워진다.
          event.preventDefault()
          document.getElementById('content')?.focus()
        }}
      >
        {t.common.skipToContent}
      </a>
      <header className="shell-header">
        {variant === 'board' && <MenuButton />}
        <h1 className={variant === 'board' ? 'visually-hidden' : 'shell-title'}>{title}</h1>
        {status}
        <MainNav className="nav-top" />
      </header>
      <main id="content" className="shell-main" tabIndex={-1}>
        {records && <SaveErrorAlert />}
        {records && <WriterBanner />}
        {/* 기록판에는 상태 줄이 있다. */}
        {variant === 'page' && <CaptureNotice />}
        {/* 기록 중에는 새 버전을 권하지 않는다. */}
        {variant === 'page' && <UpdateNotice />}
        {children}
      </main>
      <LegalFooter />
      {variant === 'page' && <MainNav className="nav-bottom" />}
    </div>
  )
}

function MainNav({ className, id }: { className: string; id?: string }) {
  const { t } = useI18n()
  return (
    <nav className={className} id={id} aria-label={t.common.nav.label}>
      <Link to="/">{t.common.nav.board}</Link>
      <Link to="/shoes">{t.common.nav.shoes}</Link>
      <Link to="/settings">{t.common.nav.settings}</Link>
    </nav>
  )
}

function MenuButton() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  // 사파리는 버튼을 눌러도 초점을 주지 않아 onBlur만으로는 닫히지 않는다.
  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return
    setOpen(false)
    button.current?.focus()
  }
  return (
    <div
      ref={menu}
      className="menu"
      onKeyDown={closeOnEscape}
      // 지금 화면의 링크를 누르면 화면이 바뀌지 않아 저절로 닫히지도, 본문으로 초점이 가지도 않는다.
      onClick={(event) => {
        if (!(event.target as Element).closest('a')) return
        setOpen(false)
        requestAnimationFrame(keepFocus)
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={open ? t.common.nav.close : t.common.nav.open}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={open ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
        </svg>
      </button>
      {open && <MainNav className="menu-list" id={id} />}
    </div>
  )
}

export function LegalFooter() {
  const { t } = useI18n()
  return (
    <footer className="shell-footer">
      <p>{t.common.footer.toolNotice}</p>
      <nav aria-label={t.common.footer.label}>
        <Link to="/about">{t.common.footer.about}</Link>
        <Link to="/terms">{t.common.footer.terms}</Link>
        <Link to="/privacy">{t.common.footer.privacy}</Link>
      </nav>
    </footer>
  )
}
