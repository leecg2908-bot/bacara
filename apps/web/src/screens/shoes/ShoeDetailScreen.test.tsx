// @vitest-environment jsdom
import * as core from '@scoreboard/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { downloadFile } from '../../downloadFile.ts'
import { TOAST_MS, ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ShoeDetailScreen } from './ShoeDetailScreen.tsx'

vi.mock('@scoreboard/core', async (original) => {
  const actual = await original<typeof core>()
  return { ...actual, buildRoads: vi.fn(actual.buildRoads) }
})
vi.mock('../../downloadFile.ts', async (original) => ({ ...(await original<object>()), downloadFile: vi.fn() }))

const ID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const TEXT = 'BbPPTTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBB'
const shoe = (patch: Partial<core.Shoe> = {}) => shoeOf(TEXT, { id: ID, status: 'closed', title: '=1+1', ...patch })

beforeEach(() => window.history.replaceState(null, '', `/shoes/${ID}`))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function show(options: Parameters<typeof fakeServices>[0] = { shoes: [shoe()] }, fake = fakeServices(options), shoeId = ID) {
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ShoeDetailScreen shoeId={shoeId} />
      </ToastProvider>
    </ServicesContext>,
  )
  return fake
}
const slider = () => screen.findByRole('slider', { name: '볼 시점' }) as Promise<HTMLInputElement>
const moveTo = (position: number) => fireEvent.change(screen.getByRole('slider'), { target: { value: String(position) } })
const bigRoad = () => screen.getByRole('img', { name: /^대로/ }).getAttribute('aria-label')
const askLabels = () => screen.getAllByRole('button', { name: /^다음이/ }).map((button) => button.getAttribute('aria-label'))
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('되짚기', () => {
  it('슬라이더 위치까지의 로드와 問路를 보여 주고 저장된 기록은 바꾸지 않는다', async () => {
    const fake = fakeServices({ shoes: [shoe()] })
    const save = vi.spyOn(fake.services.shoes, 'save')
    const before = structuredClone(fake.currentShoes())
    show({}, fake)
    expect((await slider()).value).toBe('43')
    expect(screen.getAllByRole('img', { name: /^(대로|구슬판|대안로|소로|갑충로),/ })).toHaveLength(5)
    expect(bigRoad()).toContain('43판')
    const atEnd = askLabels()

    moveTo(12)
    expect(bigRoad()).toContain('12판')
    expect(screen.getByRole('img', { name: /^구슬판/ }).querySelectorAll('[data-mark]')).toHaveLength(12)
    const ask = core.buildAskRoad(fake.currentShoes()[0]!.rounds.slice(0, 12))
    const word = { red: '빨강', blue: '파랑', none: '없음' }
    expect(askLabels()[0]).toContain(`대안로 ${word[ask.banker.eye ?? 'none']}, 소로 ${word[ask.banker.small ?? 'none']}`)
    expect(screen.getByText('12 / 43판')).toBeTruthy()

    moveTo(0)
    expect(bigRoad()).toBe('대로, 기록 없음')
    moveTo(43)
    expect(bigRoad()).toContain('43판')
    expect(askLabels()).toEqual(atEnd)
    expect(save).not.toHaveBeenCalled()
    expect(fake.currentShoes()).toEqual(before)
  })

  it('이전, 다음 버튼으로 한 판씩 옮기고 끝에 닿아도 초점을 잃지 않는다', async () => {
    show()
    await slider()
    expect(button('다음 판').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(button('이전 판'))
    expect((await slider()).value).toBe('42')
    await userEvent.click(button('다음 판'))
    expect((await slider()).value).toBe('43')
    // 끝에 닿아 막힌 버튼은 초점을 지키고, 눌러도 넘어가지 않는다.
    act(() => button('다음 판').focus())
    await userEvent.keyboard('{Enter}')
    expect((await slider()).value).toBe('43')
    expect(document.activeElement).toBe(button('다음 판'))
  })

  it('구슬판의 판이나 표의 줄을 누르면 그 판으로 옮긴다', async () => {
    show()
    await slider()
    await userEvent.click(button(/^20판 .* 시점 보기$/))
    expect((await slider()).value).toBe('20')
    const table = screen.getByRole('table', { name: '판 목록' })
    await userEvent.click(within(table).getAllByRole('row')[5]!.querySelector('td')!)
    expect((await slider()).value).toBe('5')
    expect(within(table).getAllByRole('row')[5]!.getAttribute('aria-current')).toBe('true')
  })

  it('표는 순서, 결과, 페어, 입력 방식, 시각을 모두 보여 주고 방향키로 옮긴다', async () => {
    const rounds = shoe().rounds.map((round, index) => ({ ...round, source: index === 1 ? ('auto' as const) : index === 2 ? ('confirmed' as const) : round.source }))
    show({ shoes: [shoe({ rounds })] })
    await slider()
    const table = screen.getByRole('table', { name: '판 목록' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['판', '결과', '페어', '입력', '시각'])
    const body = within(table).getAllByRole('row').slice(1)
    expect(body).toHaveLength(43)
    expect(body[0]!.textContent).toContain('뱅커 페어')
    expect(body[0]!.textContent).toContain('수동')
    expect(body[1]!.textContent).toContain('자동')
    expect(body[2]!.textContent).toContain('확인됨')

    const stops = within(table).getAllByRole('button').filter((item) => item.tabIndex === 0)
    expect(stops).toHaveLength(1)
    act(() => stops[0]!.focus())
    await userEvent.keyboard('{Home}{ArrowDown}{Enter}')
    expect((await slider()).value).toBe('2')
  })

  it('보고 있는 판에 기록된 카드를 보여 주고, 판을 옮기면 따라 바뀐다', async () => {
    const cards = [[4, 1, 5, 2], undefined, [0, 0, 5, 3, 4, 6]]
    const rounds = shoe().rounds.slice(0, 3).map((round, index) => ({ ...round, winner: 'player' as const, ...(cards[index] && { cards: cards[index] }) }))
    show({ shoes: [shoe({ rounds })] })
    await slider()
    const hands = (name: string) =>
      within(screen.getByRole('region', { name })).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling!.textContent, ...within(term.parentElement!).getAllByRole('listitem').map((item) => item.textContent)])
    expect(hands('3판에 기록된 카드')).toEqual([['플레이어', '합 9', '10·J·Q·K', '5', '4'], ['뱅커', '합 9', '10·J·Q·K', '3', '6']])

    await userEvent.click(button('이전 판'))
    expect(screen.queryByRole('region', { name: /기록된 카드/ })).toBeNull()
    expect(screen.getByText('2판에는 기록된 카드가 없어요')).toBeTruthy()

    await userEvent.click(within(screen.getByRole('table', { name: '판 목록' })).getAllByRole('row')[1]!)
    expect(hands('1판에 기록된 카드')).toEqual([['플레이어', '합 9', '4', '5'], ['뱅커', '합 3', 'A', '2']])

    moveTo(0)
    expect(screen.queryByText(/기록된 카드/)).toBeNull()
  })

  it('카드가 하나도 없는 슈에는 카드 자리를 만들지 않는다', async () => {
    show()
    await slider()
    expect(screen.queryByText(/카드/)).toBeNull()
  })

  it('로드는 판이나 위치가 바뀔 때만 계산한다', async () => {
    const fake = show()
    await slider()
    const calls = vi.mocked(core.buildRoads).mock.calls.length
    await act(() => fake.services.shoes.rename(ID, '새 이름'))
    await screen.findByRole('heading', { name: '새 이름' })
    expect(core.buildRoads).toHaveBeenCalledTimes(calls)
  })
})

describe('이름', () => {
  it('60자까지 바꾸고 비우면 시작 시각으로 부른다', async () => {
    const fake = show()
    await slider()
    const input = screen.getByRole('textbox', { name: '슈 이름' }) as HTMLInputElement
    expect(input.maxLength).toBe(60)
    expect(input.value).toBe('=1+1')
    await userEvent.clear(input)
    await userEvent.type(input, '  저녁 슈  {Enter}')
    expect(await screen.findByRole('heading', { name: '저녁 슈' })).toBeTruthy()
    expect(screen.getByText('이름을 저장했어요')).toBeTruthy()
    await userEvent.clear(input)
    await userEvent.click(button('이름 저장'))
    expect(await screen.findByRole('heading', { name: /\d.*슈$/ })).toBeTruthy()
    expect(fake.currentShoes()[0]!.title).toBe('')
  })

  it('한 번도 저장하지 못한 슈의 이름은 저장했다고 하지 않고, 적은 이름을 남겨 둔다', async () => {
    show({ shoes: [], recorder: { shoe: shoe({ title: '', status: 'active' }) }, device: { saveState: 'failed' } })
    await slider()
    const input = screen.getByRole('textbox', { name: '슈 이름' }) as HTMLInputElement
    await userEvent.type(input, '3번 테이블{Enter}')
    expect(await screen.findByText('처리하지 못했어요. 다시 시도해 주세요.')).toBeTruthy()
    expect(screen.queryByText('이름을 저장했어요')).toBeNull()
    expect(input.value).toBe('3번 테이블')
  })
})

describe('동작', () => {
  it('화면과 같은 판을 CSV와 JSON으로 내보낸다', async () => {
    const fake = show()
    await slider()
    moveTo(3)
    await userEvent.click(button('CSV 내보내기'))
    await userEvent.click(button('JSON 내보내기'))
    const [csv, json] = vi.mocked(downloadFile).mock.calls
    expect(csv).toEqual(['=1+1.csv', core.shoesToCsv(fake.currentShoes()), 'text/csv'])
    expect(csv![1]).toContain("'=1+1")
    expect(json).toEqual(['=1+1.json', core.shoesToJson(fake.currentShoes()), 'application/json'])
  })

  it.each([
    ['이미 저장된 슈', [shoe({ status: 'active' })]],
    ['한 번도 저장하지 못한 슈', []],
  ])('저장하지 못한 판도 화면과 내보낸 파일에 모두 들어 있다: %s', async (_, shoes) => {
    const recording = { ...shoe({ status: 'active' }), rounds: shoeOf(`${TEXT}PPP`).rounds }
    show({ shoes, recorder: { shoe: recording }, device: { saveState: 'failed' } })
    expect((await slider()).max).toBe('46')
    // 저장 실패 알림에도 내보내기가 있다.
    const actions = within(screen.getByRole('region', { name: '슈 관리' }))
    await userEvent.click(actions.getByRole('button', { name: 'CSV 내보내기' }))
    await userEvent.click(actions.getByRole('button', { name: 'JSON 내보내기' }))
    const [csv, json] = vi.mocked(downloadFile).mock.calls
    expect(csv![1]).toBe(core.shoesToCsv([recording]))
    expect(json![1]).toBe(core.shoesToJson([recording]))
  })

  it('권한을 넘긴 뒤 다른 탭이 이어 적었으면 저장된 판을 보여 주고 내보낸다. 이 탭에만 있는 판은 알림에서 내려받는다', async () => {
    const stored = shoe({ status: 'active' })
    const mine = { ...stored, rounds: shoeOf('BPBP').rounds }
    show({ shoes: [stored], recorder: { shoe: mine, isOvertaken: true }, device: { saveState: 'failed', isWriter: false } })
    expect((await slider()).max).toBe('43')
    for (const place of [screen.getByRole('region', { name: '슈 관리' }), screen.getByRole('alert')]) {
      await userEvent.click(within(place).getByRole('button', { name: 'JSON 내보내기' }))
    }
    const files = vi.mocked(downloadFile).mock.calls.map(([, content]) => content)
    expect(files).toEqual([core.shoesToJson([stored]), core.shoesToJson([mine])])
  })

  it('이어서 기록하면 기록 중이던 슈를 닫고 기록판으로 간다', async () => {
    const fake = show({ shoes: [shoe(), shoeOf('BP', { id: OTHER, startedAt: 1 })] })
    await slider()
    await userEvent.click(button('이어서 기록'))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(fake.services.recorder.getSnapshot().shoe?.id).toBe(ID)
    expect(fake.currentShoes().find((item) => item.id === OTHER)?.status).toBe('closed')
  })

  it('열지 못하면 화면에 남아 알린다', async () => {
    const fake = fakeServices({ shoes: [shoe()] })
    vi.spyOn(fake.services.recorder, 'openShoe').mockResolvedValue(false)
    show({}, fake)
    await slider()
    await userEvent.click(button('이어서 기록'))
    expect((await screen.findByRole('alert')).textContent).toContain('처리하지 못했어요')
    expect(window.location.pathname).toBe(`/shoes/${ID}`)
  })

  it('삭제하면 숨기고 목록으로 가며 되돌릴 수 있다', async () => {
    const fake = fakeServices({ shoes: [shoe({ status: 'active' })] })
    const purge = vi.spyOn(fake.services.shoes, 'purge')
    show({}, fake)
    await slider()
    await userEvent.click(button('삭제'))
    await waitFor(() => expect(window.location.pathname).toBe('/shoes'))
    expect(fake.services.recorder.getSnapshot().shoe).toBeNull()
    expect(screen.queryByText('슈를 찾을 수 없어요')).toBeNull()
    await userEvent.click(button('되돌리기'))
    await waitFor(() => expect(fake.services.recorder.getSnapshot().shoe?.rounds).toHaveLength(43))
    expect(purge).not.toHaveBeenCalled()
  })

  it('알림이 끝나면 완전히 지운다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fake = show()
    await slider()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(button('삭제'))
    await waitFor(() => expect(window.location.pathname).toBe('/shoes'))
    await act(() => vi.advanceTimersByTimeAsync(TOAST_MS + 100))
    expect(fake.currentShoes()).toEqual([])
  })

  it('기록 권한이 없으면 바꾸는 버튼만 비활성이다', async () => {
    show({ shoes: [shoe()], device: { isWriter: false } })
    await slider()
    for (const name of ['이어서 기록', '삭제', '이름 저장']) expect(button(name).disabled, name).toBe(true)
    expect((screen.getByRole('textbox', { name: '슈 이름' }) as HTMLInputElement).disabled).toBe(true)
    for (const name of ['CSV 내보내기', 'JSON 내보내기', '이전 판']) expect(button(name).disabled, name).toBe(false)
  })
})

describe('없는 슈', () => {
  it.each([
    ['없는 ID', [shoe()], OTHER],
    ['숨긴 슈', [shoe({ deletedAt: 1 })], ID],
  ])('%s는 안내와 목록 버튼을 보여 준다', async (_, shoes, shoeId) => {
    show({ shoes }, undefined, shoeId)
    expect(await screen.findByText('슈를 찾을 수 없어요')).toBeTruthy()
    expect(screen.getByRole('link', { name: '슈 기록으로' }).getAttribute('href')).toBe('/shoes')
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('불러오지 못하면 없는 슈로 말하지 않고 다시 시도하게 한다', async () => {
    const fake = fakeServices({ shoes: [shoe()] })
    vi.spyOn(fake.services.shoes, 'get').mockRejectedValueOnce(new Error('broken'))
    show({}, fake)
    const alert = await screen.findByRole('alert')
    expect(screen.queryByText('슈를 찾을 수 없어요')).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    expect(await slider()).toBeTruthy()
  })
})
