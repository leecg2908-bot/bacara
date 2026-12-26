// @vitest-environment jsdom
import { MAX_ROUNDS } from '@scoreboard/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, roundsOf, shoeOf } from '../../testing/fakeServices.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'vibrate')
})

function open(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ScoreboardScreen />
        <input aria-label="다른 입력 칸" />
      </ToastProvider>
    </ServicesContext>,
  )
  const recorded = () => fake.services.recorder.getSnapshot().shoe?.rounds ?? []
  const text = () => recorded().map((round) => round.winner.charAt(0).toUpperCase() + (round.bankerPair ? 'b' : '') + (round.playerPair ? 'p' : '')).join('')
  return { ...fake, recorded, text, user: userEvent.setup() }
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })

/** 버튼의 이름. 화면에만 보이는 문자(aria-hidden)는 뺀다. */
function nameOf(item: HTMLElement) {
  const copy = item.cloneNode(true) as HTMLElement
  copy.querySelectorAll('[aria-hidden]').forEach((part) => part.remove())
  return item.getAttribute('aria-label') ?? copy.textContent
}

describe('결과 입력', () => {
  it('켜 둔 페어와 함께 한 판을 넣고 페어를 끈다', async () => {
    const { text, user } = open()
    await user.click(button('뱅커 페어'))
    expect(button('뱅커 페어').getAttribute('aria-pressed')).toBe('true')
    await user.click(button('뱅커'))
    expect(text()).toBe('Bb')
    expect(button('뱅커 페어').getAttribute('aria-pressed')).toBe('false')
    await user.click(button('타이'))
    expect(text()).toBe('BbT')
  })

  it('연속으로 빠르게 10번 눌러도 10판이 모두 기록된다', () => {
    const { text } = open()
    const [banker, player] = [button('뱅커'), button('플레이어')]
    for (let index = 0; index < 10; index += 1) fireEvent.click(index % 3 ? banker : player)
    expect(text()).toBe('PBBPBBPBBP')
  })

  // 브라우저는 누르고 있는 Enter가 되풀이될 때마다 버튼을 누른다.
  it('Enter를 누르고 있어도 한 번만 누른 것으로 본다', () => {
    open({ shoes: [shoeOf('BPB')] })
    for (const name of ['뱅커', '타이', '뱅커 페어', '되돌리기']) {
      expect(fireEvent.keyDown(button(name), { key: 'Enter' }), name).toBe(true)
      expect(fireEvent.keyDown(button(name), { key: 'Enter', repeat: true }), name).toBe(false)
    }
    expect(fireEvent.keyDown(button('뱅커'), { key: 'Tab', repeat: true })).toBe(true)
  })

  it('표시 문자를 바꾸면 버튼의 문자만 바뀌고 이름은 그대로다', () => {
    const letters = () => [...document.querySelectorAll('.result-buttons button')].map((item) => item.textContent)
    open()
    expect(letters()).toEqual(['P플레이어', 'T타이', 'B뱅커'])
    cleanup()
    open({ settings: { markStyle: 'hanzi' } })
    expect(letters()).toEqual(['闲플레이어', '和타이', '庄뱅커'])
    expect(button('플레이어')).toBeTruthy()
    cleanup()
    // 이름과 문자가 같으면 한 번만 보인다.
    open({ settings: { markStyle: 'hanzi', locale: 'zh-Hans' } })
    expect(letters()).toEqual(['闲', '和', '庄'])
  })

  it('버튼 순서는 플레이어, 타이, 뱅커다', () => {
    open()
    const group = within(screen.getByRole('group', { name: '결과 입력' }))
    const names = group.getAllByRole('button').map(nameOf)
    expect(names.filter((name) => ['플레이어', '타이', '뱅커'].includes(name ?? ''))).toEqual(['플레이어', '타이', '뱅커'])
  })

  it('되돌리기는 여러 번 할 수 있고 되돌릴 것이 없으면 막힌다', async () => {
    const { text, user } = open()
    const isOff = () => button('되돌리기').getAttribute('aria-disabled') === 'true'
    expect(isOff()).toBe(true)
    await user.click(button('뱅커'))
    await user.click(button('플레이어'))
    expect(isOff()).toBe(false)
    await user.click(button('되돌리기'))
    expect(text()).toBe('B')
    await user.click(button('되돌리기'))
    expect(text()).toBe('')
    expect(isOff()).toBe(true)
    // 막힌 버튼은 눌러도 아무 일도 하지 않는다.
    await user.click(button('되돌리기'))
    expect(text()).toBe('')
  })

  it('키보드로 마지막 판을 되돌려도 초점이 되돌리기에 남는다', async () => {
    const { text, user } = open()
    await user.click(button('뱅커'))
    act(() => button('되돌리기').focus())
    await user.keyboard('{Enter}')
    expect(text()).toBe('')
    expect(document.activeElement).toBe(button('되돌리기'))
    expect(button('되돌리기').getAttribute('aria-disabled')).toBe('true')
  })

  it('왼손 배치를 켜면 되돌리기의 위치만 바뀐다', () => {
    const order = () => within(screen.getByRole('group', { name: '결과 입력' })).getAllByRole('button').map(nameOf)
    open()
    expect(order()).toEqual(['뱅커 페어', '플레이어 페어', '되돌리기', '플레이어', '타이', '뱅커'])
    cleanup()
    open({ settings: { leftHanded: true } })
    expect(order()).toEqual(['되돌리기', '뱅커 페어', '플레이어 페어', '플레이어', '타이', '뱅커'])
  })

  it('기록할 때 설정에 따라 진동한다', async () => {
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    const { user, services } = open()
    await user.click(button('뱅커'))
    expect(vibrate).toHaveBeenCalledTimes(1)
    await services.settings.update({ haptics: false })
    await user.click(button('뱅커'))
    expect(vibrate).toHaveBeenCalledTimes(1)
  })

  it('판 수가 가득 차면 이유를 알려 준다', async () => {
    const { text, user } = open({ shoes: [shoeOf('B'.repeat(200))] })
    await user.click(button('뱅커 페어'))
    await user.click(button('뱅커'))
    expect(text()).toHaveLength(200)
    expect(screen.getByText(/200판까지/)).toBeTruthy()
    // 기록하지 못했으니 켜 둔 페어도 그대로 둔다.
    expect(button('뱅커 페어').getAttribute('aria-pressed')).toBe('true')
  })
})

describe('안내', () => {
  const limit = () => screen.queryByText('한 슈에는 200판까지 기록할 수 있어요. 새 슈를 시작해 주세요.')

  it('새 슈를 시작하면 200판이 찼다는 안내를 지우고, 언어를 바꾸면 안내도 바꾼다', async () => {
    const { user, services } = open({ shoes: [shoeOf('B'.repeat(MAX_ROUNDS))] })
    await user.click(button('뱅커'))
    expect(limit()).toBeTruthy()
    await act(() => services.settings.update({ locale: 'en' }))
    expect(limit()).toBeNull()
    expect(screen.getByText(/200 rounds/)).toBeTruthy()
    await act(() => services.settings.update({ locale: 'ko' }))
    await act(() => services.recorder.startNewShoe())
    expect(limit()).toBeNull()
  })

  it('판 수가 그대로인 되돌리기도 할 때마다 읽어 준다', async () => {
    const { user, services } = open({ shoes: [shoeOf('BPB')] })
    for (const winner of ['player', 'tie', 'banker'] as const) {
      act(() => void services.recorder.dispatch({ type: 'edit', roundId: 'round-1', patch: { winner, bankerPair: false, playerPair: false } }))
    }
    await user.click(button('되돌리기'))
    const said = screen.getByText('되돌렸어요. 지금 3판')
    await user.click(button('되돌리기'))
    // 글이 같아도 새로 넣어야 화면 낭독기가 다시 읽는다.
    expect(screen.getByText('되돌렸어요. 지금 3판')).not.toBe(said)
  })
})

describe('새 슈로 바뀌는 동안', () => {
  it('지금 슈가 있으면 버튼을 막지 않아 초점이 남는다', () => {
    open({ shoes: [shoeOf('BP')], recorder: { status: 'loading' } })
    for (const name of ['뱅커 페어', '플레이어', '타이', '뱅커', '새 슈']) expect(button(name).disabled, name).toBe(false)
  })

  it('처음 불러오는 동안에는 막는다', () => {
    open({ recorder: { status: 'loading', shoe: null } })
    for (const name of ['뱅커 페어', '플레이어', '타이', '뱅커', '새 슈']) expect(button(name).disabled, name).toBe(true)
  })
})

describe('단축키', () => {
  it('B, P, T로 넣고 Z로 되돌린다', async () => {
    const { text, user } = open()
    await user.keyboard('bPtz')
    expect(text()).toBe('BP')
  })

  it('한글 자판이어도 같은 자리의 키가 동작한다', () => {
    const { text } = open()
    fireEvent.keyDown(document.body, { key: 'ㅠ', code: 'KeyB' })
    fireEvent.keyDown(document.body, { key: 'ㅔ', code: 'KeyP' })
    expect(text()).toBe('BP')
  })

  it('글을 입력하는 칸에서는 동작하지 않는다', async () => {
    const { text, user } = open()
    await user.click(screen.getByRole('textbox', { name: '다른 입력 칸' }))
    await user.keyboard('bpt')
    expect(text()).toBe('')
  })

  it('Ctrl 등과 함께 누르거나 누르고 있을 때는 동작하지 않는다', () => {
    const { text } = open()
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', metaKey: true })
    fireEvent.keyDown(document.body, { key: 't', code: 'KeyT', repeat: true })
    expect(text()).toBe('')
  })

  it('설정에서 끄거나 읽기 전용이거나 대화상자가 열려 있으면 동작하지 않는다', async () => {
    const off = open({ settings: { shortcutsEnabled: false } })
    await off.user.keyboard('b')
    expect(off.text()).toBe('')
    cleanup()
    const locked = open({ shoes: [shoeOf('P')], device: { isWriter: false } })
    await locked.user.keyboard('b')
    expect(locked.text()).toBe('P')
    cleanup()
    const editing = open({ shoes: [shoeOf('P')] })
    await editing.user.click(button('1판 플레이어 고치기'))
    await editing.user.keyboard('b')
    expect(editing.text()).toBe('P')
  })
})

describe('M-02 판 수정', () => {
  const dialog = () => within(screen.getByRole('dialog'))

  it('구슬판의 판을 눌러 결과와 페어를 고치고, 되돌리기로 취소한다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BPBPB')] })
    await user.click(button('5판 뱅커 고치기'))
    expect(screen.getByRole('dialog', { name: '5판 고치기' })).toBeTruthy()
    await user.click(dialog().getByRole('radio', { name: '플레이어' }))
    await user.click(dialog().getByRole('checkbox', { name: '뱅커 페어' }))
    await user.click(dialog().getByRole('button', { name: '저장' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(text()).toBe('BPBPPb')
    await user.click(button('되돌리기'))
    expect(text()).toBe('BPBPB')
  })

  it('플레이어 페어를 켜면 플레이어 페어만 바뀐다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BP')] })
    await user.click(button('2판 플레이어 고치기'))
    await user.click(dialog().getByRole('checkbox', { name: '플레이어 페어' }))
    await user.click(dialog().getByRole('button', { name: '저장' }))
    expect(text()).toBe('BPp')
  })

  it('앞뒤 판으로 옮기고, 바꾼 내용이 있으면 옮기지 못하게 한다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('3판 타이 고치기'))
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: '다음 판' }).disabled).toBe(true)
    await user.click(dialog().getByRole('button', { name: '이전 판' }))
    expect(screen.getByRole('dialog', { name: '2판 고치기' })).toBeTruthy()
    expect(dialog().getByRole<HTMLInputElement>('radio', { name: '플레이어' }).checked).toBe(true)
    await user.click(dialog().getByRole('radio', { name: '뱅커' }))
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: '이전 판' }).disabled).toBe(true)
    expect(dialog().getByText(/바꾼 내용이 있어요/)).toBeTruthy()
    await user.click(dialog().getByRole('button', { name: '취소' }))
    expect(text()).toBe('BPT')
  })

  it('키보드로 다음 판을 이어 눌러도 대화상자와 초점이 그대로다', async () => {
    const { user } = open({ shoes: [shoeOf('BPTB')] })
    await user.click(button('1판 뱅커 고치기'))
    const opened = screen.getByRole('dialog')
    act(() => dialog().getByRole('button', { name: '다음 판' }).focus())
    await user.keyboard('{Enter}{Enter}')
    expect(screen.getByRole('dialog', { name: '3판 고치기' })).toBe(opened)
    expect(document.activeElement).toBe(dialog().getByRole('button', { name: '다음 판' }))
    expect(dialog().getByRole<HTMLInputElement>('radio', { name: '타이' }).checked).toBe(true)
  })

  it('200판이 차 있으면 앞에 추가하지 못하는 이유를 알린다', async () => {
    const { recorded, user } = open({ shoes: [shoeOf('B'.repeat(MAX_ROUNDS))] })
    await user.click(button('200판 뱅커 고치기'))
    await user.click(dialog().getByRole('button', { name: '이 앞에 판 추가' }))
    await user.click(dialog().getByRole('radio', { name: '타이' }))
    await user.click(dialog().getByRole('button', { name: '추가' }))
    expect(dialog().getByRole('alert').textContent).toContain('200판까지')
    expect(recorded()).toHaveLength(MAX_ROUNDS)
  })

  it('고치던 판의 슈가 자동으로 닫혔다가 되돌아와도 저절로 다시 열리지 않는다', async () => {
    const { user, services } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('2판 플레이어 고치기'))
    let undo = async () => {}
    await act(async () => void ({ undo } = await services.recorder.startNewShoe()))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(() => undo())
    expect(button('2판 플레이어 고치기')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('이 판을 삭제한다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('2판 플레이어 고치기'))
    await user.click(dialog().getByRole('button', { name: '이 판 삭제' }))
    expect(text()).toBe('BT')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('content'))
  })

  it('이 앞에 판을 추가한다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('2판 플레이어 고치기'))
    await user.click(dialog().getByRole('button', { name: '이 앞에 판 추가' }))
    expect(screen.getByRole('dialog', { name: '2판 앞에 추가' })).toBeTruthy()
    const add = dialog().getByRole<HTMLButtonElement>('button', { name: '추가' })
    expect(add.disabled).toBe(true)
    await user.click(dialog().getByRole('radio', { name: '타이' }))
    await user.click(add)
    expect(text()).toBe('BTPT')
  })

  it('입력 방식을 보여 준다', async () => {
    const rounds = roundsOf('BP').map((round) => ({ ...round, source: 'auto' as const }))
    const { user } = open({ shoes: [{ ...shoeOf(''), rounds }] })
    await user.click(button('1판 뱅커 고치기'))
    expect(dialog().getByText('입력 방식: 자동 인식')).toBeTruthy()
  })
})

describe('M-03 새 슈', () => {
  it('확인하면 닫고 새 슈를 시작하며 알림에서 되돌릴 수 있다', async () => {
    const { text, user, currentShoes } = open({ shoes: [shoeOf('BPT', { title: '3번 테이블' })] })
    await user.click(button('새 슈'))
    const dialog = within(screen.getByRole('dialog', { name: '새 슈를 시작할까요?' }))
    expect(dialog.getByText(/3번 테이블에 기록한 3판/)).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: '저장하고 새 슈 시작' }))
    expect(text()).toBe('')
    expect(currentShoes()).toHaveLength(2)
    const toast = within(screen.getByRole('status', { name: '' }))
    await user.click(toast.getByRole('button', { name: '되돌리기' }))
    expect(text()).toBe('BPT')
  })

  it('취소하면 그대로 둔다', async () => {
    const { text, user } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('새 슈'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }))
    expect(text()).toBe('BPT')
  })

  it('0판이면 묻지 않고 지금 슈를 쓴다', async () => {
    const { user, currentShoes } = open({ shoes: [shoeOf('')] })
    await user.click(button('새 슈'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(1)
    expect(screen.getByText('지금 슈가 비어 있어서 그대로 써요')).toBeTruthy()
  })

  it('묻는 사이에 슈가 자동으로 바뀌면 닫고, 다음 판을 넣어도 저절로 다시 열리지 않는다', async () => {
    const { text, user, services } = open({ shoes: [shoeOf('BPT')] })
    await user.click(button('새 슈'))
    await act(async () => void (await services.recorder.startNewShoe()))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(button('뱅커'))
    expect(text()).toBe('B')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('묻는 사이에 슈가 지워지거나 비면 닫고, 다음 판을 넣어도 저절로 다시 열리지 않는다', async () => {
    const deleted = open({ shoes: [shoeOf('BPT')] })
    await deleted.user.click(button('새 슈'))
    await act(() => deleted.services.clearDevice())
    expect(screen.queryByRole('dialog')).toBeNull()
    await deleted.user.click(button('뱅커'))
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    const undone = open()
    await undone.user.click(button('뱅커'))
    await undone.user.click(button('새 슈'))
    // 대화상자가 열려 있어도 떠 있는 창에서는 되돌릴 수 있다.
    act(() => void undone.services.recorder.dispatch({ type: 'undo' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await undone.user.click(button('플레이어'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('저장하지 못해 새 슈를 시작하지 못하면 시작했다고 하지 않는다', async () => {
    const { user, services } = open({ shoes: [shoeOf('BPT')] })
    services.recorder.startNewShoe = async () => ({ undo: async () => {} })
    await user.click(button('새 슈'))
    await user.click(screen.getByRole('button', { name: '저장하고 새 슈 시작' }))
    expect(screen.queryByText('새 슈를 시작했어요')).toBeNull()
  })
})

