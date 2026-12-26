// @vitest-environment jsdom
import { buildAskRoad, buildRoads } from '@scoreboard/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices, roundsOf } from '../testing/fakeServices.ts'
import { AskRoadRows } from './AskRoadRows.tsx'
import { RoadBoard } from './RoadBoard.tsx'

afterEach(cleanup)

const wrapped = (children: ReactNode, settings = {}) => (
  <ServicesContext value={fakeServices({ settings }).services}>{children}</ServicesContext>
)
const board = (text: string, props: Partial<Parameters<typeof RoadBoard>[0]> = {}, settings = {}) => {
  const rounds = roundsOf(text)
  return wrapped(<RoadBoard kind="bigRoad" roads={buildRoads(rounds)} rounds={rounds} {...props} />, settings)
}
const marks = (container: HTMLElement) => [...container.querySelectorAll('[data-mark]')]

describe('화면 낭독기 요약', () => {
  it.each([
    ['BPBBB', { kind: 'bigRoad' }, '대로, 5판, 마지막 결과 뱅커 3연속'],
    ['BPBTBT', { kind: 'beadPlate' }, '구슬판, 6판, 마지막 결과 타이'],
    ['BTB', { kind: 'bigRoad' }, '대로, 3판, 마지막 결과 뱅커 2연속'],
    ['', { kind: 'bigRoad' }, '대로, 기록 없음'],
    ['BPB', { kind: 'eye' }, '대안로, 1칸, 마지막 칸 빨강'],
    ['B', { kind: 'small' }, '소로, 기록 없음'],
  ] as const)('%s %o', (text, props, summary) => {
    render(board(text, props))
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(summary)
  })
})

describe('모양', () => {
  it('대로는 타이와 페어를 같은 칸에 겹친다', () => {
    const { container } = render(board('BbTTPp'))
    const [banker, player] = marks(container)
    expect(marks(container)).toHaveLength(2)
    expect(banker?.getAttribute('data-mark')).toBe('banker')
    expect(banker?.querySelector('[data-pair="banker"]')).toBeTruthy()
    expect(banker?.querySelector('[data-tie]')?.textContent).toBe('2')
    expect(player?.querySelector('[data-pair="player"]')).toBeTruthy()
    expect(player?.querySelector('[data-tie]')).toBeNull()
  })

  it('타이가 한 번이면 숫자 없이 사선만 그린다', () => {
    const { container } = render(board('BT'))
    expect(container.querySelector('[data-tie]')?.textContent).toBe('')
  })

  it.each([
    ['latin', 'BPT'],
    ['hanzi', '庄闲和'],
  ])('구슬판 문자는 설정(%s)을 따른다', (markStyle, letters) => {
    const { container } = render(board('BPT', { kind: 'beadPlate' }, { markStyle }))
    expect(marks(container).map((mark) => mark.textContent).join('')).toBe(letters)
  })

  it('중국점은 로드마다 모양이 다르다', () => {
    const shapes = (['eye', 'small', 'cockroach'] as const).map((kind) => {
      const { container } = render(board('BPBPBP', { kind }))
      return marks(container)[0]?.innerHTML.replace(/class="[^"]*"/g, '')
    })
    expect(new Set(shapes).size).toBe(3)
  })

  it('예상 칸은 읽은 기록과 구분해 그린다', () => {
    const { container } = render(board('BPB', { kind: 'eye', preview: { row: 1, col: 0, color: 'blue' } }))
    expect(marks(container)).toHaveLength(1)
    expect(container.querySelector('[data-preview]')?.getAttribute('data-preview')).toBe('blue')
  })
})

describe('구슬판에서 판 고르기', () => {
  it('누르면 그 판의 번호를 알려 주고 Tab은 한 번만 멈춘다', async () => {
    const onSelectRound = vi.fn()
    render(board('BPTBPTB', { kind: 'beadPlate', onSelectRound, selectLabel: 'edit' }))
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(7)
    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: '5판 플레이어 고치기' }))
    expect(onSelectRound).toHaveBeenCalledWith(4)
  })

  it('방향키로 옮긴다. 아래는 다음 판, 오른쪽은 6판 뒤다', async () => {
    render(board('BPTBPTBP', { kind: 'beadPlate', onSelectRound: vi.fn(), selectLabel: 'edit' }))
    const user = userEvent.setup()
    await user.tab()
    // 처음에는 마지막 판에 초점이 간다. 가장 자주 고치는 판이다.
    const focused = () => document.activeElement?.getAttribute('aria-label')
    while (!focused()?.startsWith('8판')) await user.tab()
    await user.keyboard('{ArrowUp}')
    expect(focused()).toContain('7판')
    await user.keyboard('{ArrowLeft}')
    expect(focused()).toContain('1판')
    await user.keyboard('{ArrowRight}{ArrowDown}')
    expect(focused()).toContain('8판')
    await user.keyboard('{ArrowDown}')
    expect(focused()).toContain('8판')
    await user.keyboard('{Home}')
    expect(focused()).toContain('1판')
  })
})

describe('최신 열로 이동', () => {
  /** jsdom은 크기를 계산하지 않으므로 화면에 5열이 보이고 한 칸이 20px라고 정한다. */
  function sized(container: HTMLElement) {
    const scroller = container.querySelector<HTMLElement>('[data-scroller]')!
    Object.defineProperty(scroller, 'clientWidth', { value: 100, configurable: true })
    Object.defineProperty(scroller, 'scrollWidth', { get: () => Number(scroller.dataset.columns) * 20, configurable: true })
    return scroller
  }
  const alternating = (count: number) => 'BP'.repeat(count).slice(0, count)

  it('새 판이 들어오면 따라가고, 직접 옮긴 뒤에는 멈추고 버튼을 보여 준다', async () => {
    const { container, rerender } = render(board(alternating(20)))
    const scroller = sized(container)
    rerender(board(alternating(21)))
    expect(scroller.scrollLeft).toBe((20 + 2) * 20 - 100)
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()

    scroller.scrollLeft = 0
    fireEvent.scroll(scroller)
    const latest = screen.getByRole('button', { name: '최신으로' })
    rerender(board(alternating(22)))
    expect(scroller.scrollLeft).toBe(0)

    await userEvent.click(latest)
    expect(scroller.scrollLeft).toBe((21 + 2) * 20 - 100)
    fireEvent.scroll(scroller)
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()
  })

  it('누른 버튼이 사라지면 초점을 본문에 둔다', async () => {
    const { container } = render(
      <main id="content" tabIndex={-1}>
        {board(alternating(20))}
      </main>,
    )
    fireEvent.scroll(sized(container))
    act(() => screen.getByRole('button', { name: '최신으로' }).focus())
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })
})

describe('최신 칸이 보이는 자리', () => {
  const scrollerOf = (container: HTMLElement, visible = 5) => {
    const scroller = container.querySelector<HTMLElement>('[data-scroller]')!
    Object.defineProperty(scroller, 'clientWidth', { value: visible * 20, configurable: true })
    // 열이 적으면 빈칸으로 채워 화면 폭과 같아진다.
    Object.defineProperty(scroller, 'scrollWidth', { get: () => Math.max(visible, Number(scroller.dataset.columns)) * 20, configurable: true })
    return scroller
  }
  /** 왼쪽 끝에서 센, 보이는 첫 열과 마지막 열 */
  const shown = (scroller: HTMLElement) => [scroller.scrollLeft / 20, (scroller.scrollLeft + scroller.clientWidth) / 20 - 1] as const

  it('긴 꼬리 뒤에 새 줄이 시작되면 꼬리 끝이 아니라 새 칸을 보여 준다', () => {
    const { container, rerender } = render(board('B'.repeat(24)))
    const scroller = scrollerOf(container)
    rerender(board('B'.repeat(25)))
    // 꼬리가 이어지는 동안에는 꼬리 끝을 따라간다.
    expect(shown(scroller)[1]).toBeGreaterThanOrEqual(19)
    rerender(board(`${'B'.repeat(25)}P`))
    const [first, last] = shown(scroller)
    expect(first).toBeLessThanOrEqual(1)
    expect(last).toBeGreaterThanOrEqual(1)
    fireEvent.scroll(scroller)
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()
  })

  it('점멸하는 칸이 있으면 그 칸을 보여 주고, 끄면 돌아온다', () => {
    const text = 'BP'.repeat(10)
    const { container, rerender } = render(board(text, { kind: 'eye' }))
    const scroller = scrollerOf(container)
    rerender(board(text, { kind: 'eye', preview: { row: 5, col: 13, color: 'red' } }))
    expect(shown(scroller)[1]).toBeGreaterThanOrEqual(13)
    rerender(board(text, { kind: 'eye', preview: { row: 0, col: 1, color: 'blue' } }))
    expect(shown(scroller)[0]).toBeLessThanOrEqual(1)
    rerender(board(text, { kind: 'eye' }))
    expect(shown(scroller)[1]).toBeGreaterThanOrEqual(12)
  })

  it('옮겨 본 뒤에 판이 줄어 모든 열이 보이면 다시 최신 칸을 따라간다', () => {
    const { container, rerender } = render(board('BP'.repeat(10)))
    const scroller = scrollerOf(container)
    rerender(board('BP'.repeat(11)))
    scroller.scrollLeft = 0
    fireEvent.scroll(scroller)
    expect(screen.getByRole('button', { name: '최신으로' })).toBeTruthy()
    // 새 슈. 이미 맨 왼쪽이라 스크롤 이벤트는 오지 않는다.
    rerender(board(''))
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()
    rerender(board('BP'.repeat(10)))
    expect(shown(scroller)[1]).toBeGreaterThanOrEqual(19)
  })

  it('옮겨 본 뒤에 화면을 돌려 모든 열이 보이면 최신으로 버튼이 사라진다', () => {
    let resized = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {
        resized = () => {}
      }
    })
    const { container } = render(board('BP'.repeat(10)))
    const scroller = scrollerOf(container)
    fireEvent.scroll(scroller)
    expect(screen.getByRole('button', { name: '최신으로' })).toBeTruthy()
    scrollerOf(container, 15)
    act(() => resized())
    expect(screen.getByRole('button', { name: '최신으로' }), '아직 넘친다').toBeTruthy()
    scrollerOf(container, 30)
    act(() => resized())
    expect(screen.queryByRole('button', { name: '최신으로' })).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('AskRoadRows', () => {
  const rows = (text: string, onPreview?: (winner: 'banker' | 'player' | null) => void) =>
    wrapped(<AskRoadRows ask={buildAskRoad(roundsOf(text))} {...(onPreview && { onPreview })} />)
  // 샘플 영상 12판째 화면과 같은 순서 (specs/screens/scoreboard.yaml)
  const SAMPLE = 'BPPPBPPPPPBP'

  it('두 줄을 읽어 준다', () => {
    render(rows(SAMPLE, vi.fn()))
    expect(screen.getAllByRole('button').map((row) => row.getAttribute('aria-label'))).toEqual([
      '다음이 뱅커면 대안로 빨강, 소로 파랑, 갑충로 빨강',
      '다음이 플레이어면 대안로 파랑, 소로 빨강, 갑충로 파랑',
    ])
  })

  it('값이 없으면 빈칸이 아니라 회색 줄을 그린다', () => {
    const { container } = render(rows('B', vi.fn()))
    expect(container.querySelectorAll('[data-ask="none"]')).toHaveLength(6)
    expect(screen.getAllByRole('button')[0]?.getAttribute('aria-label')).toBe('다음이 뱅커면 대안로 없음, 소로 없음, 갑충로 없음')
  })

  it('가리키면 미리보기를 켜고 벗어나면 끈다', async () => {
    const onPreview = vi.fn()
    render(rows(SAMPLE, onPreview))
    const user = userEvent.setup()
    const [banker] = screen.getAllByRole('button')
    await user.hover(banker!)
    expect(onPreview).toHaveBeenLastCalledWith('banker')
    await user.unhover(banker!)
    expect(onPreview).toHaveBeenLastCalledWith(null)
  })

  it('키보드로 초점만 옮겨도 미리보기를 켜고 떠나면 끈다', async () => {
    const onPreview = vi.fn()
    render(rows(SAMPLE, onPreview))
    const user = userEvent.setup()
    for (const winner of ['banker', 'player', null]) {
      await user.tab()
      expect(onPreview).toHaveBeenLastCalledWith(winner)
    }
  })

  it('누르면 켜진 채로 남고 다시 누르거나 판이 바뀌면 꺼진다', async () => {
    const onPreview = vi.fn()
    const { rerender } = render(rows(SAMPLE, onPreview))
    const user = userEvent.setup()
    const player = () => screen.getAllByRole('button')[1]!
    await user.click(player())
    await user.unhover(player())
    expect(onPreview).toHaveBeenLastCalledWith('player')
    expect(player().getAttribute('aria-pressed')).toBe('true')
    await user.click(player())
    expect(onPreview).toHaveBeenLastCalledWith(null)
    await user.click(player())
    await user.unhover(player())
    act(() => rerender(rows(`${SAMPLE}P`, onPreview)))
    expect(onPreview).toHaveBeenLastCalledWith(null)
  })

  it('미리보기가 없는 곳에서는 누를 수 없는 줄로 그린다', () => {
    const { container } = render(rows(SAMPLE))
    expect(screen.queryByRole('button')).toBeNull()
    expect(within(container).getAllByRole('img')).toHaveLength(2)
  })
})
