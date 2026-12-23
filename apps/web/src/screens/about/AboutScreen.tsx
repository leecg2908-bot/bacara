import type { MouseEvent } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { goBack, Link, navigate } from '../../router.tsx'
import { LegalDocument } from './LegalDocument.tsx'
import { OpenSource } from './OpenSource.tsx'
import { RoadGuide } from './RoadGuide.tsx'
import { ToolNotice } from './ToolNotice.tsx'
import './about.css'

export type AboutDocument = 'guide' | 'terms' | 'privacy'

const TABS = [
  ['guide', '/about'],
  ['terms', '/terms'],
  ['privacy', '/privacy'],
] as const

/** 탭을 바꿔도 기록을 쌓지 않는다. 그래야 뒤로 버튼이 안내에 들어오기 전 화면으로 간다. */
function switchTab(event: MouseEvent<HTMLAnchorElement>, to: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  navigate(to, { replace: true })
}

export function AboutScreen({ document }: { document: AboutDocument }) {
  const { t } = useI18n()
  const back = (
    <button type="button" className="button about-back" onClick={goBack}>
      {t.about.back}
    </button>
  )
  return (
    <AppShell title={t.about.title} status={back}>
      <div className="about">
        <nav className="about-tabs" aria-label={t.about.documents}>
          {TABS.map(([tab, path]) => (
            <Link key={tab} to={path} aria-current={tab === document ? 'page' : undefined} onClick={(event) => switchTab(event, path)}>
              {t.about.tabs[tab]}
            </Link>
          ))}
        </nav>
        {document === 'guide' ? (
          <>
            <ToolNotice />
            <RoadGuide />
            <OpenSource />
          </>
        ) : (
          <LegalDocument key={document} kind={document} />
        )}
      </div>
    </AppShell>
  )
}
