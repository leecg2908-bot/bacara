// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { ToastProvider } from '../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../testing/fakeServices.ts'
import { useFloating } from './FloatingContext.ts'
import { FloatingProvider } from './FloatingProvider.tsx'

const features = vi.hoisted(() => ({ floating: true }))
vi.mock('../features.ts', () => ({ features }))

const added: Element[] = []

afterEach(() => {
  cleanup()
  features.floating = true
  for (const element of added.splice(0)) element.remove()
  Reflect.deleteProperty(window, 'documentPictureInPicture')
})

/** 떠 있는 창 대신 쓴다. iframe은 본 문서와 다른 window와 document를 가진다. */
function fakeWindow() {
  const frame = document.body.appendChild(document.createElement('iframe'))
  added.push(frame)
  const target = frame.contentWindow!
  target.close = vi.fn(() => void target.dispatchEvent(new Event('pagehide')))
  return target
}

function addStyle(text: string) {
  const style = document.createElement('style')
  style.textContent = text
  added.push(style)
  document.head.append(style)
}
function addStylesheet(href: string) {
  const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href })
  added.push(link)
  document.head.append(link)
}

function Controls() {
  const { isOpen, open, close, showApp } = useFloating()
  return (
    <>
      <button onClick={open}>열기</button>
      <button onClick={close}>닫기</button>
      <button onClick={showApp}>본 창으로</button>
      <p>{isOpen ? '열려 있음' : '닫혀 있음'}</p>
    </>
  )
}

function show(openWindow?: () => Promise<Window>, options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices({ shoes: [shoeOf('BPT')], ...options })
  const view = render(
    <StrictMode>
      <ServicesContext value={fake.services}>
        <ToastProvider>
          <FloatingProvider openWindow={openWindow}>
            <Controls />
          </FloatingProvider>
        </ToastProvider>
      </ServicesContext>
    </StrictMode>,
  )
  return { ...fake, ...view, user: userEvent.setup() }
}
const press = (name: string) => act(async () => screen.getByRole('button', { name }).click())
const inside = (target: Window) => within(target.document.body)
const failure = () => screen.queryByText('떠 있는 창을 열지 못했어요. 다시 시도해 주세요')

describe('열고 닫기', () => {
  it('누른 처리 안에서 바로 창을 열고 같은 기록을 그 창에 그린다', async () => {
    const target = fakeWindow()
    const openWindow = vi.fn(async () => target)
    const { services } = show(openWindow)
    expect(screen.getByText('닫혀 있음')).toBeTruthy()
    act(() => {
      screen.getByRole('button', { name: '열기' }).click()
      // 브라우저는 누른 처리가 끝난 뒤에 부르면 창을 열어 주지 않는다.
      expect(openWindow).toHaveBeenCalledOnce()
    })
    expect(await screen.findByText('열려 있음')).toBeTruthy()
    expect(inside(target).getByRole('button', { name: '수동 입력 중 3판 기록판 열기' })).toBeTruthy()

    await userEvent.setup({ document: target.document }).click(inside(target).getByRole('button', { name: '뱅커' }))
    expect(services.recorder.getSnapshot().shoe?.rounds).toHaveLength(4)
    expect(inside(target).getByRole('button', { name: '수동 입력 중 4판 기록판 열기' })).toBeTruthy()
  })

  it('하나만 연다. 여는 중이거나 열려 있으면 다시 열지 않는다', async () => {
    let finish: (opened: Window) => void = () => {}
    const openWindow = vi.fn(() => new Promise<Window>((resolve) => (finish = resolve)))
    show(openWindow)
    await press('열기')
    await press('열기')
    await act(async () => finish(fakeWindow()))
    await press('열기')
    expect(openWindow).toHaveBeenCalledOnce()
  })

  it('사용자가 창을 닫으면 정리하고 다시 열 수 있다', async () => {
    const [first, second] = [fakeWindow(), fakeWindow()]
    const openWindow = vi.fn(async () => second).mockImplementationOnce(async () => first)
    show(openWindow)
    await press('열기')
    act(() => void first.dispatchEvent(new Event('pagehide')))
    expect(screen.getByText('닫혀 있음')).toBeTruthy()
    expect(first.document.body.textContent).toBe('')
    await press('열기')
    expect(screen.getByText('열려 있음')).toBeTruthy()
    expect(inside(second).getByRole('button', { name: '뱅커' })).toBeTruthy()
  })

  it('버튼으로 닫는다', async () => {
    const target = fakeWindow()
    show(async () => target)
    await press('닫기')
    await press('열기')
    await press('닫기')
    expect(target.close).toHaveBeenCalled()
    expect(screen.getByText('닫혀 있음')).toBeTruthy()
  })

  it('기록판이 있는 본 창을 앞으로 가져온다', async () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
    show(async () => fakeWindow())
    await press('본 창으로')
    expect(focus).toHaveBeenCalledOnce()
    focus.mockRestore()
  })

  it('앱이 사라지면 창도 닫는다', async () => {
    const target = fakeWindow()
    const { unmount } = show(async () => target)
    await press('열기')
    expect(target.close).not.toHaveBeenCalled()
    unmount()
    expect(target.close).toHaveBeenCalled()
  })

  it('열지 못하면 알리고 다시 시도할 수 있다', async () => {
    const target = fakeWindow()
    const openWindow = vi.fn(async () => target).mockImplementationOnce(() => Promise.reject(new DOMException('no', 'NotAllowedError')))
    show(openWindow)
    await press('열기')
    expect(failure()).toBeTruthy()
    expect(screen.getByText('닫혀 있음')).toBeTruthy()
    await press('열기')
    expect(screen.getByText('열려 있음')).toBeTruthy()
  })
})

describe('단축키', () => {
  const type = (target: Window, code: string) => act(() => void target.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: code.at(-1)!.toLowerCase(), code, bubbles: true, cancelable: true })))

  it('창에 초점이 있어도 B, P, T로 넣고 Z로 되돌리며, 설정에서 끄면 듣지 않는다', async () => {
    const target = fakeWindow()
    const { services } = show(async () => target)
    const text = () => services.recorder.getSnapshot().shoe!.rounds.map(({ winner }) => winner.charAt(0)).join('')
    await press('열기')
    for (const code of ['KeyB', 'KeyP', 'KeyT']) type(target, code)
    expect(text()).toBe('bptbpt')
    type(target, 'KeyZ')
    expect(text()).toBe('bptbp')
    await act(() => services.settings.update({ shortcutsEnabled: false }))
    type(target, 'KeyB')
    expect(text()).toBe('bptbp')
  })
})

describe('지원하지 않는 곳', () => {
  it('브라우저에 기능이 없으면 아무 일도 하지 않는다', async () => {
    show()
    await press('열기')
    expect(screen.getByText('닫혀 있음')).toBeTruthy()
    expect(failure()).toBeNull()
  })

  it('기능을 끄면 열지 않는다', async () => {
    features.floating = false
    const openWindow = vi.fn(async () => fakeWindow())
    show(openWindow)
    await press('열기')
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('브라우저의 떠 있는 창을 기본 크기로 연다', async () => {
    const target = fakeWindow()
    const requestWindow = vi.fn(async () => target)
    window.documentPictureInPicture = { requestWindow }
    show()
    await press('열기')
    expect(requestWindow).toHaveBeenCalledExactlyOnceWith({ width: 320, height: 240 })
    expect(screen.getByText('열려 있음')).toBeTruthy()
  })
})

describe('창의 문서', () => {
  const styles = (target: Window) =>
    [...target.document.head.querySelectorAll('style, link[rel="stylesheet"]')].map((item) => (item instanceof target.window.HTMLLinkElement ? item.href : item.textContent))

  it('본 문서의 스타일을 같은 순서로 옮기고 새로 만들지 않는다', async () => {
    addStylesheet('/assets/index.css')
    addStyle('.a { color: red }')
    const target = fakeWindow()
    show(async () => target)
    await press('열기')
    expect(styles(target)).toEqual(['http://localhost:3000/assets/index.css', '.a { color: red }'])
  })

  it('창은 인터넷이 끊기면 스타일 파일을 받지 못하므로 본 문서가 받은 글도 같은 순서로 넣는다', async () => {
    const files: Record<string, string> = { '/assets/index.css': '.first { color: red }', '/assets/board.css': '.second { color: red }' }
    const replies: (() => void)[] = []
    vi.stubGlobal('fetch', vi.fn((url: string) => new Promise((resolve) => replies.push(() => resolve(new Response(files[new URL(url).pathname]))))))
    Object.keys(files).forEach(addStylesheet)
    const target = fakeWindow()
    show(async () => target)
    await press('열기')
    // 응답이 거꾸로 와도 순서는 그대로다.
    await act(async () => replies.toReversed().forEach((reply) => reply()))
    const selectors = () => target.document.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => (rule as CSSStyleRule).selectorText))
    await waitFor(() => expect(selectors()).toEqual(['.first', '.second']))
    vi.unstubAllGlobals()
  })

  it('파일을 받기 전에도, 끝내 받지 못해도 본 문서가 읽어 둔 규칙으로 꾸민다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))
    addStylesheet('/assets/index.css')
    const read = new CSSStyleSheet()
    read.replaceSync('.first { color: red }')
    Object.defineProperty(added.at(-1), 'sheet', { value: read })
    const target = fakeWindow()
    show(async () => target)
    await press('열기')
    expect(target.document.adoptedStyleSheets.map((sheet) => (sheet.cssRules[0] as CSSStyleRule).selectorText)).toEqual(['.first'])
    vi.unstubAllGlobals()
  })

  it('나중에 불러온 스타일도 따라간다. 중국어 글꼴은 중국어를 고를 때 불러온다', async () => {
    const target = fakeWindow()
    show(async () => target)
    await press('열기')
    addStylesheet('/assets/noto-sans-sc.css')
    document.head.append(document.createElement('meta'))
    added.push(document.head.lastElementChild!)
    await waitFor(() => expect(styles(target)).toEqual(['http://localhost:3000/assets/noto-sans-sc.css']))
    expect(target.document.head.querySelector('meta')).toBeNull()
  })

  it('언어와 제목을 맞추고, 언어를 바꾸면 따라 바뀐다', async () => {
    const target = fakeWindow()
    const { services } = show(async () => target)
    await press('열기')
    expect(target.document.documentElement.lang).toBe('ko')
    expect(target.document.title).toBe('떠 있는 창')
    await act(() => services.settings.update({ locale: 'zh-Hans' }))
    expect(target.document.documentElement.lang).toBe('zh-Hans')
    expect(target.document.title).toBe('浮动窗口')
    expect(inside(target).getByRole('button', { name: '撤销' })).toBeTruthy()
  })
})
