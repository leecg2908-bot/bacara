import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Locale } from '@scoreboard/core'
import { features } from '../features.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { useToast } from '../layout/Toast.tsx'
import { FloatingContext } from './FloatingContext.ts'
import { FloatingWindow } from './FloatingWindow.tsx'
// 창에는 본 문서의 스타일을 복사하므로 창을 열기 전부터 본 문서에 있어야 한다.
import './floatingWindow.css'

declare global {
  interface Window {
    /** TypeScript의 DOM 타입에 아직 없고, 지원하지 않는 브라우저에도 없다. */
    documentPictureInPicture?: { requestWindow(size: { width: number; height: number }): Promise<Window> }
  }
}

/** 창을 연다. 지원하지 않으면 undefined. */
type OpenWindow = () => Promise<Window> | undefined

const openBrowserWindow: OpenWindow = () => window.documentPictureInPicture?.requestWindow({ width: 320, height: 240 })

/** 라우터 바깥에 두어 화면을 옮겨도 창이 남는다. 본 탭을 닫으면 브라우저가 창도 닫는다. */
export function FloatingProvider({ children, openWindow = openBrowserWindow }: { children: ReactNode; openWindow?: OpenWindow }) {
  const { t, locale } = useI18n()
  const toast = useToast()
  const [opened, setOpened] = useState<Window | null>(null)
  /** 여는 중이거나 열려 있다. 창은 하나만 연다. */
  const isTaken = useRef(false)

  const open = useCallback(() => {
    if (!features.floating || isTaken.current) return
    const request = openWindow()
    if (!request) return
    isTaken.current = true
    request.then(
      (next) => {
        next.addEventListener('pagehide', () => {
          isTaken.current = false
          setOpened(null)
        })
        setOpened(next)
      },
      () => {
        isTaken.current = false
        toast.show({ message: t.floating.failed })
      },
    )
  }, [openWindow, toast, t])
  const close = useCallback(() => opened?.close(), [opened])

  useLayoutEffect(() => (opened ? mirrorStyles(opened) : undefined), [opened])
  useLayoutEffect(() => {
    if (opened) applyLanguage(opened.document, locale, t.floating.title)
  }, [opened, locale, t])
  useEffect(() => () => opened?.close(), [opened])

  const value = useMemo(() => ({ isOpen: opened !== null, open, close, showApp: () => window.focus() }), [opened, open, close])
  return (
    <FloatingContext value={value}>
      {children}
      {opened && createPortal(<FloatingWindow view={opened} />, opened.document.body)}
    </FloatingContext>
  )
}

function applyLanguage(target: Document, locale: Locale, title: string) {
  target.documentElement.lang = locale
  target.title = title
}

/** 본 문서의 스타일을 창에 옮긴다. 중국어 글꼴처럼 나중에 불러오는 것도 따라간다. */
function mirrorStyles(view: Window): () => void {
  const target = view.document
  const copy = (nodes: Iterable<Node>) => {
    for (const node of nodes) {
      if (!(node instanceof Element && node.matches('style, link[rel="stylesheet"]'))) continue
      target.head.append(target.importNode(node, true))
      if (node instanceof HTMLLinkElement) addText(view as Window & typeof globalThis, node)
    }
  }
  copy(document.head.children)
  const observer = new MutationObserver((records) => records.forEach((record) => copy(record.addedNodes)))
  observer.observe(document.head, { childList: true })
  return () => observer.disconnect()
}

/** 창은 서비스 워커가 맡지 않아 인터넷이 끊기면 스타일 파일을 받지 못한다. 본 문서가 받은 글을 함께 넣는다. */
function addText(view: Window & typeof globalThis, link: HTMLLinkElement) {
  const sheet = new view.CSSStyleSheet({ baseURL: link.href })
  // 받는 순서와 상관없이 본 문서의 순서를 지킨다.
  view.document.adoptedStyleSheets.push(sheet)
  // 그동안은 본 문서가 읽어 둔 규칙으로 꾸민다. 브라우저가 규칙을 글로 바꾸며 일부를 잃으므로 파일을 받으면 갈아 끼운다.
  if (link.sheet) sheet.replaceSync(Array.from(link.sheet.cssRules, (rule) => rule.cssText).join('\n'))
  void fetch(link.href)
    .then((response) => response.text())
    .then((text) => sheet.replace(text))
    .catch(() => {})
}
