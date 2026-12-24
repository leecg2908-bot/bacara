// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { TOAST_MS, ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ShoeListScreen } from './ShoeListScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/shoes'))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** 기기 시간대의 날짜 */
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 30).getTime()
const three = () => [
  shoeOf('BPPT', { id: id(1), title: '첫째', startedAt: at(20, 23), status: 'closed' }),
  shoeOf('BB', { id: id(2), title: '둘째', startedAt: at(21, 0), status: 'closed', conflictOf: id(9) }),
  shoeOf('P', { id: id(3), title: '셋째', startedAt: at(22) }),
]

function show(options: Parameters<typeof fakeServices>[0] = { shoes: three() }, fake = fakeServices(options)) {
  const view = render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ShoeListScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, ...view }
}
const rows = () => within(screen.getByRole('list', { name: '저장된 슈' })).getAllByRole('listitem')
const names = () => rows().map((row) => within(row).getByRole('link').textContent)
const loaded = () => screen.findByRole('list', { name: '저장된 슈' })

describe('목록', () => {
  it('최근에 시작한 순서로 이름, 판 수, 횟수, 작은 대로, 사본 표시를 보여 준다', async () => {
    show()
    expect(screen.getByText('불러오는 중')).toBeTruthy()
    await loaded()
    expect(names()).toEqual(['셋째', '둘째', '첫째'])
    const first = rows()[2]!
    expect(first.textContent).toContain('4판')
    expect(first.textContent).toMatch(/뱅커\s*1.*플레이어\s*2.*타이\s*1/)
    expect(first.querySelectorAll('svg [data-mark]')).toHaveLength(3)
    expect(within(first).getByRole('link').getAttribute('href')).toBe(`/shoes/${id(1)}`)
    expect(rows()[1]!.textContent).toContain('충돌로 만든 사본')
    expect(rows()[0]!.textContent).not.toContain('충돌로 만든 사본')
    expect(rows()[0]!.textContent).toContain('기록 중')
  })

  it('저장된 슈가 없으면 안내와 기록 시작 버튼을 보여 준다', async () => {
    show({ shoes: [] })
    expect(await screen.findByText('저장된 슈가 없어요')).toBeTruthy()
    expect(screen.getByRole('link', { name: '기록 시작' }).getAttribute('href')).toBe('/')
    expect(screen.queryByLabelText('시작일')).toBeNull()
  })

  it('저장소가 바뀌면 다시 읽는다', async () => {
    const { services } = show()
    await loaded()
    await act(() => services.shoes.rename(id(3), '새 이름'))
    expect(names()[0]).toBe('새 이름')
  })

  it('저장하지 못한 판과 슈도 빠뜨리지 않는다', async () => {
    const stored = shoeOf('BPB', { id: id(1), title: '첫째' })
    const unsaved = { ...stored, rounds: shoeOf('BPBPPP').rounds }
    show({ shoes: [stored], recorder: { shoe: unsaved }, device: { saveState: 'failed' } })
    await loaded()
    expect(rows()[0]!.textContent).toContain('6판')
    cleanup()
    // 한 번도 저장하지 못한 슈
    show({ shoes: [{ ...stored, status: 'closed' }], recorder: { shoe: { ...unsaved, id: id(2), title: '둘째' } }, device: { saveState: 'failed' } })
    await loaded()
    expect(names()).toEqual(['둘째', '첫째'])
  })

  it('권한을 넘긴 뒤 다른 탭이 이어 적었으면 저장된 판을 보여 준다', async () => {
    const stored = shoeOf('BPBTTTTT', { id: id(1), title: '첫째' })
    const mine = { ...stored, rounds: shoeOf('BPBP').rounds }
    show({ shoes: [stored], recorder: { shoe: mine, isOvertaken: true }, device: { saveState: 'failed', isWriter: false } })
    await loaded()
    expect(rows()[0]!.textContent).toContain('8판')
  })

  it('저장하지 못하는 동안 새 슈를 시작해도 기록 중인 슈는 하나다', async () => {
    const recordingNames = () => rows().flatMap((row) => (row.textContent!.includes('기록 중') ? [within(row).getByRole('link').textContent] : []))
    const shoes = [shoeOf('BPBPP', { id: id(1), title: '첫째' })]
    const shoe = shoeOf('BB', { id: id(2), title: '둘째' })
    show({ shoes, recorder: { shoe }, device: { saveState: 'failed' } })
    await loaded()
    expect(names()).toEqual(['둘째', '첫째'])
    expect(recordingNames()).toEqual(['둘째'])
    cleanup()
    // 권한을 넘겼으면 다른 탭이 저장된 슈에 이어 적는다.
    show({ shoes, recorder: { shoe, isOvertaken: true }, device: { saveState: 'failed', isWriter: false } })
    await loaded()
    expect(names()).toEqual(['둘째', '첫째'])
    expect(recordingNames()).toEqual(['첫째'])
  })

  it('불러오지 못하면 알리고 다시 시도한다', async () => {
    const fake = fakeServices({ shoes: three() })
    const list = vi.spyOn(fake.services.shoes, 'list').mockRejectedValueOnce(new Error('broken'))
    show({}, fake)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('슈 기록을 불러오지 못했어요')
    expect(screen.queryByText('저장된 슈가 없어요')).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    await loaded()
    expect(list).toHaveBeenCalledTimes(2)
  })
})

describe('날짜 필터', () => {
  it('하루를 고르면 그날 시작한 슈만 보이고 URL에 남는다', async () => {
    const { unmount } = show()
    await loaded()
    fireEvent.change(screen.getByLabelText('시작일'), { target: { value: '2026-12-21' } })
    fireEvent.change(screen.getByLabelText('종료일'), { target: { value: '2026-12-21' } })
    expect(window.location.search).toBe('?from=2026-12-21&to=2026-12-21')
    expect(names()).toEqual(['둘째'])
    // 새로고침
    unmount()
    show()
    await loaded()
    expect(names()).toEqual(['둘째'])
    expect((screen.getByLabelText('시작일') as HTMLInputElement).value).toBe('2026-12-21')
  })

  it('잘못된 값은 무시한다', async () => {
    window.history.replaceState(null, '', '/shoes?from=2026-02-31&to=abc')
    show()
    await loaded()
    expect(names()).toHaveLength(3)
    expect((screen.getByLabelText('시작일') as HTMLInputElement).value).toBe('')
  })

  it('결과가 없으면 저장된 슈가 없을 때와 다르게 안내하고 해제할 수 있다', async () => {
    window.history.replaceState(null, '', '/shoes?from=2027-01-01')
    show()
    expect(await screen.findByText('이 기간에 시작한 슈가 없어요')).toBeTruthy()
    expect(screen.queryByText('저장된 슈가 없어요')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '필터 해제' }))
    expect(window.location.search).toBe('')
    expect(names()).toHaveLength(3)
    expect(document.activeElement).toBe(screen.getByLabelText('시작일'))
  })
})

describe('슈 300개', () => {
  const many = () => Array.from({ length: 300 }, (_, i) => shoeOf('BP', { id: id(i + 1), title: `슈 ${i + 1}`, startedAt: at(1) - i * 60_000, status: 'closed' }))

  it('보이는 줄만 그리고 스크롤하면 그 자리의 줄을 그린다', async () => {
    show({ shoes: many() })
    const list = await loaded()
    expect(rows().length).toBeLessThan(20)
    expect(rows()[0]!.getAttribute('aria-setsize')).toBe('300')
    expect(names()[0]).toBe('슈 1')

    const rowHeight = parseFloat(list.style.height) / 300
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -200 * rowHeight } as DOMRect)
    act(() => void window.dispatchEvent(new Event('scroll')))
    expect(rows().length).toBeLessThan(20)
    expect(names()).toContain('슈 201')
    expect(names()).not.toContain('슈 1')
  })

  it('초점이 있는 줄은 화면 밖으로 나가도 남긴다', async () => {
    show({ shoes: many() })
    const list = await loaded()
    const link = screen.getByRole('link', { name: '슈 2' })
    act(() => link.focus())
    const rowHeight = parseFloat(list.style.height) / 300
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -200 * rowHeight } as DOMRect)
    act(() => void window.dispatchEvent(new Event('scroll')))
    expect(document.activeElement).toBe(link)
    expect(names()).toContain('슈 3')
  })
})

it('줄 높이는 가장 긴 내용이 잘리지 않는 높이로 정한다', async () => {
  // jsdom은 높이를 계산하지 않는다. 좁은 화면이나 큰 글자에서 글이 여러 줄로 넘어간 것으로 한다.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('shoe-sample') ? 230 : 0
  })
  show()
  const list = await loaded()
  expect(list.style.height).toBe(`${3 * 230}px`)
  expect(rows().map((row) => row.style.height)).toEqual(['230px', '230px', '230px'])
  // 재는 줄은 읽히지도 초점을 받지도 않는다.
  expect(rows()).toHaveLength(3)
  expect(list.querySelector('.shoe-sample')!.getAttribute('aria-hidden')).toBe('true')
  // 목록에 있는 표시만 넣어 잰다.
  expect(list.querySelector('.shoe-sample')!.textContent).toContain('충돌로 만든 사본')
})

it('줄 높이를 재는 날짜에는 어느 해에나 연도가 있다', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  for (const year of [2026, 2028, 2032]) {
    vi.setSystemTime(new Date(year, 5, 1))
    show()
    const list = await loaded()
    expect(list.querySelector('.shoe-sample .shoe-meta')!.textContent, `${year}년`).toMatch(/\d{4}년/)
    cleanup()
  }
})

describe('삭제', () => {
  const remove = (name: string) => userEvent.click(screen.getByRole('button', { name: `${name} 삭제` }))

  it('바로 사라지고 되돌리면 판 기록까지 복원한다', async () => {
    const { currentShoes } = show()
    await loaded()
    const before = currentShoes().find((shoe) => shoe.id === id(2))!.rounds
    await remove('둘째')
    expect(names()).toEqual(['셋째', '첫째'])
    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(names()).toEqual(['셋째', '둘째', '첫째']))
    expect(currentShoes().find((shoe) => shoe.id === id(2))!.rounds).toEqual(before)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: '둘째' })))
  })

  it('알림이 끝난 뒤에만 완전히 지운다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fake = fakeServices({ shoes: three() })
    const purge = vi.spyOn(fake.services.shoes, 'purge')
    show({}, fake)
    await loaded()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: '둘째 삭제' }))
    expect(purge).not.toHaveBeenCalled()
    act(() => void (document.activeElement as HTMLElement).blur())
    await act(() => vi.advanceTimersByTimeAsync(TOAST_MS + 100))
    expect(purge).toHaveBeenCalledWith(id(2))
  })

  it('이어서 지워도 앞의 슈를 되돌릴 수 있다', async () => {
    const { currentShoes } = show()
    await loaded()
    await remove('첫째')
    await remove('둘째')
    expect(names()).toEqual(['셋째'])
    await userEvent.click(within(screen.getByText('삭제했어요: 첫째').parentElement!).getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(names()).toEqual(['셋째', '첫째']))
    expect(currentShoes().find((shoe) => shoe.id === id(2))!.deletedAt).toBeDefined()
  })

  it('키보드로 지우면 바로 되돌릴 수 있게 되돌리기에 초점을 두고, 떠나면 다음 줄로 간다', async () => {
    show()
    await loaded()
    const user = userEvent.setup()
    const removeByKey = async (name: string) => {
      act(() => screen.getByRole('button', { name: `${name} 삭제` }).focus())
      await user.keyboard('{Enter}')
      await waitFor(() => expect(document.activeElement?.textContent).toBe('되돌리기'))
    }
    await removeByKey('둘째')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: '둘째' })))
    await removeByKey('둘째')
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '첫째' }))
    await removeByKey('첫째')
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '셋째' }))
  })

  it('지운 슈를 다른 곳에서 되살리면 다시 보인다', async () => {
    const { services, currentShoes } = show()
    await loaded()
    const second = currentShoes().find((shoe) => shoe.id === id(2))!
    await remove('둘째')
    await waitFor(() => expect(names()).toEqual(['셋째', '첫째']))
    // 다른 기기가 그 슈를 고쳐 동기화가 되살렸다. 이 화면의 되돌리기를 거치지 않는다.
    await act(() => services.shoes.restore(second))
    await waitFor(() => expect(names()).toEqual(['셋째', '둘째', '첫째']))
  })

  it('초점이 다음 줄, 이전 줄, 기록 시작 순으로 옮겨 간다', async () => {
    show()
    await loaded()
    await remove('둘째')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '첫째' }))
    await remove('첫째')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '셋째' }))
    await remove('셋째')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '기록 시작' }))
  })

  it('지우지 못하면 줄을 남기고 알린다', async () => {
    const fake = fakeServices({ shoes: three() })
    vi.spyOn(fake.services.shoes, 'hide').mockRejectedValueOnce(new Error('broken'))
    show({}, fake)
    await loaded()
    await remove('둘째')
    expect((await screen.findByRole('alert')).textContent).toContain('처리하지 못했어요')
    expect(names()).toEqual(['셋째', '둘째', '첫째'])
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull()
  })

  it('한 번도 저장하지 못한 슈는 지웠다고 하지 않는다', async () => {
    show({ shoes: [], recorder: { shoe: shoeOf('BPB', { id: id(1), title: '첫째' }) }, device: { saveState: 'failed' } })
    await loaded()
    await remove('첫째')
    expect((await screen.findByText('처리하지 못했어요. 다시 시도해 주세요.')).getAttribute('role')).toBe('alert')
    expect(names()).toEqual(['첫째'])
    expect(screen.queryByText(/삭제했어요/)).toBeNull()
  })

  it('기록 권한이 없으면 삭제할 수 없다', async () => {
    show({ shoes: three(), device: { isWriter: false } })
    await loaded()
    expect((screen.getByRole('button', { name: '둘째 삭제' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
