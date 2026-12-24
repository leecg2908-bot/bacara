// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { Region } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { RegionEditor } from './RegionEditor.tsx'

const profile = SCREEN_PROFILES[0]!
const SIZE = { width: 1280, height: 720 }
/** 화소로 왼쪽 320, 위 360, 오른쪽 960, 아래 540 */
const REGION: Region = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }
const READ = { board: look(winnersOf('BPP'), profile), candidates: [winnersOf('BPP')] }
const MISREAD: Partial<FakeSession> = { board: look(winnersOf('BPP'), profile), candidates: [], problem: 'no-match' }

beforeEach(() => {
  // jsdom은 크기를 계산하지 않는다. 미리보기의 너비를 640px로 정해 전체를 볼 때 1px이 공유 화면의 2화소가 되게 한다.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 640, height: 360 } as DOMRect)
  Element.prototype.setPointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function show(capture: Partial<FakeSession> = {}, settings = {}) {
  const fake = fakeServices({
    settings,
    capture: { state: 'calibrating', profileId: profile.id, preview: {} as MediaStream, sourceSize: SIZE, region: REGION, ...capture },
  })
  render(
    <ServicesContext value={fake.services}>
      <RegionEditor />
    </ServicesContext>,
  )
  const session = () => fake.screen.session.getSnapshot()
  return {
    ...fake,
    user: userEvent.setup(),
    session,
    update: (values: Partial<FakeSession>) => act(() => fake.screen.session.set({ ...session(), ...values })),
    /** 왼쪽, 위, 오른쪽, 아래의 화소 위치 */
    edges: () => {
      const { x, y, width, height } = session().region!
      return [x * SIZE.width, y * SIZE.height, (x + width) * SIZE.width, (y + height) * SIZE.height].map((edge) => Math.round(edge * 100) / 100)
    },
  }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const topLeft = () => button(/^왼쪽 위 모서리/)
const bottomRight = () => button(/^오른쪽 아래 모서리/)
const whole = () => button(/^영역 전체 옮기기/)
/** 미리보기에서 보이는 범위. 확대하면 화면이 상자보다 커진다. */
const shown = () => {
  const { width, left, top } = (screen.getByLabelText('공유한 화면') as HTMLVideoElement).style
  return { width, left, top }
}

describe('미리보기', () => {
  it('로드 판의 위치를 정하기 전에는 미리보기와 찾는 중이라는 문구만 보여 준다', () => {
    const { update } = show({ region: undefined })
    expect(screen.getByLabelText('공유한 화면')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('화면에서 로드 판을 찾고 있어요')
    expect(screen.queryAllByRole('button')).toEqual([])
    update({ region: REGION })
    expect(screen.getByRole('status').textContent).toBe('')
    expect(topLeft()).toBeTruthy()
  })

  it('프로필이 읽는 곳마다 격자를 겹친다', () => {
    show()
    const parts = [...document.querySelectorAll('[data-part]')].map((part) => part.getAttribute('data-part'))
    expect(parts.sort()).toEqual(Object.keys(profile.parts).sort())
  })
})

describe('손잡이', () => {
  it('이름에 지금 위치가 있고 방향키 안내가 설명으로 붙는다', () => {
    show()
    const names = screen.getAllByRole('button', { description: '모서리를 고르고 방향키를 누르면 1px, Shift와 함께 누르면 10px씩 움직여요.' }).map((handle) => handle.getAttribute('aria-label'))
    expect(names).toEqual([
      '영역 전체 옮기기, 가로 320px, 세로 360px',
      '왼쪽 위 모서리, 가로 320px, 세로 360px',
      '오른쪽 위 모서리, 가로 960px, 세로 360px',
      '왼쪽 아래 모서리, 가로 320px, 세로 540px',
      '오른쪽 아래 모서리, 가로 960px, 세로 540px',
    ])
  })

  it('방향키는 공유 화면의 1화소씩, Shift와 함께 누르면 10화소씩 옮긴다', async () => {
    const { user, edges } = show()
    topLeft().focus()
    await user.keyboard('{ArrowRight}')
    expect(edges()).toEqual([321, 360, 960, 540])
    expect(document.activeElement?.getAttribute('aria-label')).toBe('왼쪽 위 모서리, 가로 321px, 세로 360px')
    await user.keyboard('{ArrowDown}{ArrowLeft}{ArrowUp}{ArrowUp}')
    expect(edges()).toEqual([320, 359, 960, 540])
    await user.keyboard('{Shift>}{ArrowUp}{ArrowLeft}{/Shift}')
    expect(edges()).toEqual([310, 349, 960, 540])
    bottomRight().focus()
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}{ArrowRight}')
    expect(edges()).toEqual([310, 349, 961, 550])
    whole().focus()
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}{ArrowUp}')
    expect(edges()).toEqual([320, 348, 971, 549])
  })

  it('방향키로 화면이 스크롤되지 않게 하고 다른 키와 단축키는 막지 않는다', () => {
    const { edges } = show()
    expect(fireEvent.keyDown(topLeft(), { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(topLeft(), { key: 'Tab' })).toBe(true)
    // Alt+왼쪽은 브라우저의 뒤로 가기다.
    expect(fireEvent.keyDown(topLeft(), { key: 'ArrowLeft', altKey: true })).toBe(true)
    expect(edges()).toEqual([320, 361, 960, 540])
  })

  it('끌면 누른 곳에서 움직인 거리만큼 옮기고 놓은 뒤에는 따라오지 않는다', () => {
    const { edges } = show()
    const pointer = { pointerId: 1, button: 0 }
    fireEvent.pointerDown(topLeft(), { ...pointer, clientX: 50, clientY: 80 })
    expect(edges()).toEqual([320, 360, 960, 540])
    fireEvent.pointerMove(topLeft(), { ...pointer, clientX: 60, clientY: 75 })
    expect(edges()).toEqual([340, 350, 960, 540])
    // 두 번째 손가락은 무시한다.
    fireEvent.pointerMove(topLeft(), { pointerId: 2, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(topLeft(), { pointerId: 2 })
    fireEvent.pointerMove(topLeft(), { ...pointer, clientX: 40, clientY: 80 })
    expect(edges()).toEqual([300, 360, 960, 540])
    fireEvent.pointerUp(topLeft(), pointer)
    fireEvent.pointerMove(topLeft(), { ...pointer, clientX: 0, clientY: 0 })
    expect(edges()).toEqual([300, 360, 960, 540])
    expect(Element.prototype.setPointerCapture).toHaveBeenCalledWith(1)
  })

  it('마우스로 놓은 손잡이는 바로 방향키로 이어서 옮길 수 있다', async () => {
    const { user, edges } = show()
    // fireEvent는 사파리처럼 누른 버튼에 초점을 주지 않는다.
    fireEvent.pointerDown(bottomRight(), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(bottomRight(), { pointerId: 1 })
    await user.keyboard('{ArrowRight}')
    expect(edges()).toEqual([320, 360, 961, 540])
  })

  it('안쪽을 끌면 크기를 그대로 두고 옮긴다. 오른쪽 단추로는 끌지 않는다', () => {
    const { edges } = show()
    fireEvent.pointerDown(whole(), { pointerId: 1, button: 2, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(whole(), { pointerId: 1, clientX: 30, clientY: 0 })
    expect(edges()).toEqual([320, 360, 960, 540])
    fireEvent.pointerDown(whole(), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(whole(), { pointerId: 1, clientX: 30, clientY: -20 })
    expect(edges()).toEqual([380, 320, 1020, 500])
    // 창을 옮기는 등으로 끊겨도 끌기가 끝난다.
    fireEvent.pointerCancel(whole(), { pointerId: 1 })
    fireEvent.pointerMove(whole(), { pointerId: 1, clientX: 0, clientY: 0 })
    expect(edges()).toEqual([380, 320, 1020, 500])
  })
})

describe('화살표 버튼', () => {
  const press = async (user: ReturnType<typeof userEvent.setup>, ...names: string[]) => {
    for (const name of names) await user.click(button(new RegExp(`^${name}`)))
  }
  const target = () => screen.getByRole('group').getAttribute('aria-label')

  it('손잡이를 끌지 않고 눌러 고른 뒤 버튼으로 1px씩 옮긴다', async () => {
    const { user, edges } = show()
    await user.click(bottomRight())
    expect(target()).toBe('오른쪽 아래 모서리')
    expect(bottomRight().getAttribute('aria-pressed')).toBe('true')
    expect(topLeft().getAttribute('aria-pressed')).toBe('false')
    expect(edges()).toEqual([320, 360, 960, 540])
    await press(user, '오른쪽으로', '아래로', '아래로')
    expect(edges()).toEqual([320, 360, 961, 542])
    await press(user, '왼쪽으로', '위로')
    expect(edges()).toEqual([320, 360, 960, 541])
  })

  it('처음에는 왼쪽 위 모서리를 옮기고, 가운데를 누르면 통째로 옮긴다', async () => {
    const { user, edges } = show()
    expect(target()).toBe('왼쪽 위 모서리')
    await press(user, '왼쪽으로')
    expect(edges()).toEqual([319, 360, 960, 540])
    await user.click(whole())
    await press(user, '아래로')
    expect(edges()).toEqual([319, 361, 960, 541])
  })

  it('눌러도 초점을 받지 않는 브라우저에서도 누른 손잡이를 고른다', () => {
    show()
    fireEvent.pointerDown(bottomRight(), { pointerId: 1, button: 0 })
    fireEvent.pointerUp(bottomRight(), { pointerId: 1 })
    expect(target()).toBe('오른쪽 아래 모서리')
  })

  it('10px씩을 켜면 한 번에 10px 옮긴다', async () => {
    const { user, edges } = show()
    const big = button('10px씩')
    expect(big.getAttribute('aria-pressed')).toBe('false')
    await user.click(big)
    expect(big.getAttribute('aria-pressed')).toBe('true')
    await press(user, '왼쪽으로', '위로')
    expect(edges()).toEqual([310, 350, 960, 540])
    await user.click(big)
    await press(user, '위로')
    expect(edges()).toEqual([310, 349, 960, 540])
  })

  it('버튼의 이름에 지금 위치가 있어 화면을 보지 않아도 옮긴 것을 안다', async () => {
    const { user } = show()
    await press(user, '오른쪽으로')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('오른쪽으로, 가로 321px, 세로 360px')
  })

  it('Tab으로 손잡이에 가도 그 손잡이를 고른 것이다', () => {
    show()
    act(() => bottomRight().focus())
    expect(target()).toBe('오른쪽 아래 모서리')
  })
})

describe('자동으로 맞추기', () => {
  it('찾는 동안 다시 누를 수 없고 결과를 알린다', async () => {
    const { user, services } = show()
    let finish: (found: boolean) => void = () => {}
    const locate = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    services.capture.locate = locate
    await user.click(button('자동으로 맞추기'))
    expect(button('자동으로 맞추기').disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('화면에서 로드 판을 찾고 있어요')
    await user.click(button('자동으로 맞추기'))
    expect(locate).toHaveBeenCalledOnce()
    await act(async () => finish(false))
    expect(button('자동으로 맞추기').disabled).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('로드 판을 찾지 못했어요. 작게 보이면 라이브 화면을 키워 주세요. 모서리를 직접 옮겨도 돼요.')
    await user.click(button('자동으로 맞추기'))
    await act(async () => finish(true))
    expect(screen.getByRole('status').textContent).toBe('로드 판을 찾아서 맞췄어요')
  })

  it('찾는 동안 막혀서 잃은 초점을 돌려준다. 그 사이에 다른 곳을 눌렀으면 그대로 둔다', async () => {
    const { user, services } = show()
    let finish: (found: boolean) => void = () => {}
    services.capture.locate = () => new Promise<boolean>((resolve) => (finish = resolve))
    // jsdom과 달리 브라우저는 막힌 버튼에서 초점을 뺀다.
    await user.click(button('자동으로 맞추기'))
    act(() => button('자동으로 맞추기').blur())
    await act(async () => finish(true))
    await waitFor(() => expect(document.activeElement).toBe(button('자동으로 맞추기')))
    await user.click(button('자동으로 맞추기'))
    act(() => topLeft().focus())
    await act(async () => finish(true))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement).toBe(topLeft())
  })

  it('찾은 뒤에 직접 옮기면 찾았다는 문구를 지운다', async () => {
    const { user } = show()
    await user.click(button('자동으로 맞추기'))
    expect(screen.getByRole('status').textContent).toBe('로드 판을 찾아서 맞췄어요')
    topLeft().focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('찾는 사이에 직접 옮기면 찾지 못했다고 하지 않는다', async () => {
    const { user, services } = show()
    let finish: (found: boolean) => void = () => {}
    services.capture.locate = () => new Promise<boolean>((resolve) => (finish = resolve))
    await user.click(button('자동으로 맞추기'))
    topLeft().focus()
    await user.keyboard('{ArrowRight}')
    expect(button('자동으로 맞추기').disabled).toBe(false)
    await act(async () => finish(false))
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('크게 보는 중에 찾으면 찾은 곳을 크게 보여 준다', async () => {
    const { user, services, update } = show(READ)
    const before = shown()
    services.capture.locate = async () => {
      update({ region: { ...REGION, x: 0.27 } })
      return true
    }
    await user.click(button('자동으로 맞추기'))
    expect(shown()).not.toEqual(before)
    expect(shown().width).toBe(before.width)
  })
})

describe('크게 보기', () => {
  it('처음 읽은 결과가 정상이면 크게 시작하고 그 뒤에는 누를 때만 바뀐다', async () => {
    const { user, update } = show()
    expect(shown().width).toBe('100%')
    update(READ)
    const zoomed = shown()
    expect(parseFloat(zoomed.width)).toBeGreaterThan(150)
    expect(button('전체 보기')).toBeTruthy()
    update(MISREAD)
    expect(shown()).toEqual(zoomed)
    await user.click(button('전체 보기'))
    expect(shown()).toEqual({ width: '100%', left: '0%', top: '0%' })
    update(READ)
    expect(shown().width).toBe('100%')
    await user.click(button('크게 보기'))
    expect(shown()).toEqual(zoomed)
  })

  it('처음 읽은 결과가 맞지 않으면 전체를 보여 준다', () => {
    const { update } = show(MISREAD)
    expect(button('크게 보기')).toBeTruthy()
    update(READ)
    expect(shown().width).toBe('100%')
  })

  it('크게 보면 같은 거리를 끌어도 더 조금 움직인다', () => {
    const { edges } = show(READ)
    const zoom = parseFloat(shown().width) / 100
    fireEvent.pointerDown(topLeft(), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(topLeft(), { pointerId: 1, clientX: 10, clientY: 0 })
    expect(edges()[0]).toBeCloseTo(320 + 20 / zoom, 1)
  })

  it('보이는 범위를 벗어나도 끄는 동안에는 그대로 두고, 놓은 뒤에 다시 잡는다', () => {
    show(READ)
    const before = shown()
    fireEvent.pointerDown(whole(), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(whole(), { pointerId: 1, clientX: 4, clientY: 0 })
    fireEvent.pointerUp(whole(), { pointerId: 1 })
    expect(shown()).toEqual(before)
    fireEvent.pointerDown(whole(), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(whole(), { pointerId: 1, clientX: 300, clientY: 0 })
    expect(shown()).toEqual(before)
    fireEvent.pointerUp(whole(), { pointerId: 1 })
    expect(shown().left).not.toBe(before.left)
  })
})

it.each([
  ['en', 'Line up automatically', 'Top left corner, 320px across, 360px down'],
  ['zh-Hans', '自动对准', '左上角，横向 320px，纵向 360px'],
] as const)('%s로도 보여 준다', (locale, auto, corner) => {
  show({}, { locale })
  expect(button(auto)).toBeTruthy()
  expect(button(corner)).toBeTruthy()
})
