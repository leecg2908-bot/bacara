// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { goBack, Link, matchRoute, navigate, savedScroll, useLocation } from './router.tsx'

afterEach(cleanup)
beforeEach(() => window.history.replaceState(null, '', '/'))

function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{pathname + search}</p>
}
const where = () => screen.getByTestId('where').textContent

describe('matchRoute', () => {
  it('고정 경로와 매개변수를 읽는다', () => {
    expect(matchRoute('/shoes', '/shoes')).toEqual({})
    expect(matchRoute('/shoes/:shoeId', '/shoes/a%20b')).toEqual({ shoeId: 'a b' })
    expect(matchRoute('/shoes/:shoeId', '/shoes')).toBeNull()
    expect(matchRoute('/shoes', '/shoes/')).toEqual({})
    expect(matchRoute('/shoes/:shoeId', '/shoes/%E0%A4%A')).toBeNull()
  })
})

describe('이동', () => {
  it('링크를 누르면 새로고침 없이 이동하고 현재 위치를 표시한다', async () => {
    render(<><Link to="/shoes">목록</Link><Where /></>)
    expect(screen.getByRole('link').getAttribute('aria-current')).toBeNull()
    await userEvent.click(screen.getByRole('link'))
    expect(where()).toBe('/shoes')
    expect(screen.getByRole('link').getAttribute('aria-current')).toBe('page')
  })

  it('지금 화면의 링크를 눌러도 방문 기록을 쌓지 않는다', async () => {
    render(<><Link to="/shoes">목록</Link><Where /></>)
    const length = window.history.length
    await userEvent.click(screen.getByRole('link'))
    await userEvent.click(screen.getByRole('link'))
    expect(where()).toBe('/shoes')
    expect(window.history.length).toBe(length + 1)
  })

  it('보조 키를 누른 클릭은 브라우저에 맡긴다', async () => {
    render(<><Link to="/shoes">목록</Link><Where /></>)
    const user = userEvent.setup()
    screen.getByRole('link').addEventListener('click', (event) => event.preventDefault())
    await user.keyboard('{Meta>}')
    await user.click(screen.getByRole('link'))
    expect(where()).toBe('/')
  })

  it('바로 접속했으면 뒤로 가기는 기록판으로 간다', () => {
    window.history.replaceState(null, '', '/privacy')
    render(<Where />)
    act(() => goBack())
    expect(where()).toBe('/')
  })

  it('방문 기록을 쌓지 않고 다른 화면으로 바꾸면 앞 화면에서 보던 자리를 물려주지 않는다', () => {
    window.history.replaceState({ fromApp: true, scroll: 300 }, '', '/about')
    navigate('/about?from=2026-01-01', { replace: true })
    expect(savedScroll()).toBe(300)
    navigate('/terms', { replace: true })
    expect(savedScroll()).toBe(0)
    expect(window.history.state).toEqual({ fromApp: true })
  })

  it('앱 안에서 이동했으면 이전 화면으로 돌아간다', async () => {
    render(<Where />)
    act(() => navigate('/settings'))
    act(() => navigate('/terms'))
    const moved = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    goBack()
    await act(() => moved)
    expect(where()).toBe('/settings')
  })
})
