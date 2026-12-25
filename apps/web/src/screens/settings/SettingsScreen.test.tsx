// @vitest-environment jsdom
import { parseShoeExport, shoesToJson } from '@scoreboard/core'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { downloadFile } from '../../downloadFile.ts'
import { features } from '../../features.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { SettingsScreen } from './SettingsScreen.tsx'

vi.mock('../../downloadFile.ts', async (original) => ({ ...(await original<object>()), downloadFile: vi.fn() }))

const setVibrate = (value: unknown) => Object.defineProperty(navigator, 'vibrate', { value, configurable: true })

beforeEach(() => {
  window.history.replaceState(null, '', '/settings')
  setVibrate(() => true)
})
afterEach(() => {
  cleanup()
  vi.mocked(downloadFile).mockClear()
})

const shoes = () => [
  shoeOf('BPT', { id: '00000000-0000-4000-8000-000000000001', status: 'closed' }),
  shoeOf('PPBb', { id: '00000000-0000-4000-8000-000000000002', status: 'closed' }),
  shoeOf('B', { id: '00000000-0000-4000-8000-000000000003' }),
]

function show(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, user: userEvent.setup() }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const ready = () => waitFor(() => expect(button('전체 내보내기').disabled).toBe(false))

describe('언어와 표시 문자', () => {
  it('각 언어를 자기 이름으로 보여 주고 바꾸면 바로 모든 문구가 바뀐다', async () => {
    const { user, settings } = show()
    for (const name of ['한국어', 'English', '简体中文']) expect(screen.getByRole('radio', { name })).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: '简体中文' }))
    expect(settings.getSnapshot().locale).toBe('zh-Hans')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('设置')
    expect(screen.getByRole('switch', { name: /左手布局/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '한국어' })).toBeTruthy()
    expect(document.documentElement.lang).toBe('zh-Hans')
  })

  it('표시 문자는 언어와 별개다', async () => {
    const { user, settings } = show()
    await user.click(screen.getByRole('radio', { name: '庄 / 闲 / 和' }))
    expect(settings.getSnapshot()).toMatchObject({ markStyle: 'hanzi', locale: 'ko' })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('설정')
  })
})

describe('입력', () => {
  it.each([
    ['진동', 'haptics'],
    ['왼손 배치', 'leftHanded'],
    ['키보드 단축키', 'shortcutsEnabled'],
  ] as const)('%s 스위치를 키보드로 켜고 끈다', async (name, key) => {
    const { user, settings } = show()
    const toggle = screen.getByRole('switch', { name: new RegExp(name) })
    const before = settings.getSnapshot()[key]
    expect(toggle.getAttribute('aria-checked')).toBe(String(before))
    toggle.focus()
    await user.keyboard(' ')
    expect(settings.getSnapshot()[key]).toBe(!before)
    expect(toggle.getAttribute('aria-checked')).toBe(String(!before))
  })

  it('진동을 지원하지 않는 기기에서는 진동을 숨긴다', () => {
    setVibrate(undefined)
    show()
    expect(screen.queryByRole('switch', { name: /진동/ })).toBeNull()
    expect(screen.getByRole('switch', { name: /왼손 배치/ })).toBeTruthy()
  })
})

it('계정 기능이 꺼진 앱에서는 안내 링크의 이름에 계정을 넣지 않는다', () => {
  show()
  expect(screen.getByRole('navigation', { name: '안내와 계정' })).toBeTruthy()
  cleanup()
  Object.assign(features, { account: false })
  show()
  Object.assign(features, { account: true })
  expect(screen.getByRole('navigation', { name: '안내' })).toBeTruthy()
  expect(screen.queryByRole('link', { name: '계정' })).toBeNull()
})

describe('자동 인식', () => {
  const sections = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
  beforeEach(() => void Object.assign(features, { capture: true }))

  it('입력과 데이터 사이에 둔다', () => {
    show()
    expect(sections()).toEqual(['언어와 표시', '입력', '자동 인식', '데이터'])
  })

  it('지원하지 않는 기기이거나 기능을 껐으면 숨긴다', () => {
    show({ device: { canCapture: false } })
    expect(sections()).toEqual(['언어와 표시', '입력', '데이터'])
    cleanup()
    Object.assign(features, { capture: false })
    show()
    expect(sections()).toEqual(['언어와 표시', '입력', '데이터'])
  })
})

describe('전체 내보내기', () => {
  it('모든 슈와 판을 JSON 파일 하나로 저장한다', async () => {
    const { user } = show({ shoes: shoes() })
    await ready()
    await user.click(button('전체 내보내기'))
    expect(downloadFile).toHaveBeenCalledTimes(1)
    const [name, content, type] = vi.mocked(downloadFile).mock.calls[0]!
    expect(name).toMatch(/\.json$/)
    expect(type).toBe('application/json')
    const parsed = parseShoeExport(content)
    expect(parsed.ok && parsed.value.map((shoe) => shoe.rounds.length).sort()).toEqual([1, 3, 3])
  })

  it('안드로이드에서는 저장할 곳을 고른다고 안내한다', async () => {
    show({ shoes: shoes(), android: {} })
    await ready()
    expect(screen.getByText('저장할 곳을 고르면 모든 슈를 JSON 파일 하나로 저장해요.')).toBeTruthy()
    expect(screen.queryByText('모든 슈를 JSON 파일 하나로 이 기기에 저장해요.')).toBeNull()
  })

  it('아직 저장하지 못한 현재 슈의 판도 들어간다', async () => {
    const unsaved = shoeOf('BBBB', { id: '00000000-0000-4000-8000-000000000003' })
    const { user } = show({ shoes: shoes(), recorder: { shoe: unsaved } })
    await ready()
    await user.click(button('전체 내보내기'))
    const parsed = parseShoeExport(vi.mocked(downloadFile).mock.calls[0]![1])
    expect(parsed.ok && parsed.value.map((shoe) => shoe.rounds.length).sort()).toEqual([3, 3, 4])
  })

  it('권한을 넘긴 뒤 다른 탭이 이어 적었으면 저장된 판을 내보낸다', async () => {
    const mine = shoeOf('BBBB', { id: '00000000-0000-4000-8000-000000000003' })
    const { user } = show({ shoes: shoes(), recorder: { shoe: mine, isOvertaken: true }, device: { saveState: 'failed', isWriter: false } })
    await ready()
    await user.click(button('전체 내보내기'))
    const parsed = parseShoeExport(vi.mocked(downloadFile).mock.calls[0]![1])
    expect(parsed.ok && parsed.value.map((shoe) => shoe.rounds.length).sort()).toEqual([1, 3, 3])
  })

  it('슈가 없으면 누를 수 없고 이유를 알린다', async () => {
    show()
    expect(await screen.findByText('내보낼 슈가 없어요.')).toBeTruthy()
    const exporter = button('전체 내보내기')
    expect(exporter.disabled).toBe(true)
    expect(document.getElementById(exporter.getAttribute('aria-describedby')!)?.textContent).toBe('내보낼 슈가 없어요.')
  })
})

describe('백업 가져오기', () => {
  const input = () => document.querySelector<HTMLInputElement>('input[type=file]')!
  const jsonFile = (text: string) => new File([text], 'backup.json', { type: 'application/json' })
  const pick = (user: ReturnType<typeof userEvent.setup>, text: string) => user.upload(input(), jsonFile(text))

  it('넣을 수를 먼저 보여 주고, 확인해야 넣는다', async () => {
    const [first, second] = shoes()
    // 시험 자료의 판 ID는 슈끼리 겹친다. 시각이 다르면 다른 판이다.
    const third = shoeOf('B', { id: '00000000-0000-4000-8000-000000000003', startedAt: Date.UTC(2026, 11, 24) })
    const edited = { ...second!, rounds: second!.rounds.slice(0, 1) }
    const { user, currentShoes } = show({ shoes: [first!, edited] })
    await ready()
    await pick(user, shoesToJson([first!, second!, third]))
    const dialog = await screen.findByRole('dialog')
    for (const line of ['새로 넣을 슈: 1개', '판이 달라서 사본으로 넣을 슈: 1개', '이미 있어서 건너뛸 슈: 1개']) expect(within(dialog).getByText(line)).toBeTruthy()
    expect(within(dialog).queryByText(/서버에도 저장돼요/)).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: '취소' }))
    expect(currentShoes()).toHaveLength(2)

    // 같은 파일을 다시 고를 수 있어야 한다.
    await pick(user, shoesToJson([first!, second!, third]))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '가져오기' }))
    expect(await screen.findByText('슈 2개를 가져왔어요')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(4)
  })

  it('슈가 하나도 없는 기기에서도 가져올 수 있다', async () => {
    const { user, currentShoes } = show()
    await screen.findByText('내보낼 슈가 없어요.')
    expect(button('백업 가져오기').disabled).toBe(false)
    await pick(user, shoesToJson(shoes()))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '가져오기' }))
    expect(await screen.findByText('슈 3개를 가져왔어요')).toBeTruthy()
    expect(currentShoes().map((shoe) => shoe.status)).toEqual(['closed', 'closed', 'closed'])
  })

  it('새로 넣을 것이 없으면 닫기만 있다', async () => {
    const { user } = show({ shoes: shoes() })
    await ready()
    await pick(user, shoesToJson(shoes()))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('이 파일에는 새로 넣을 슈가 없어요.')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: '가져오기' })).toBeNull()
  })

  it.each([
    ['CSV나 다른 글', 'shoe_id,title', /JSON 파일이 아니거나 내용이 깨졌어요/],
    ['다른 앱의 JSON', '{"shoes":[]}', /JSON 파일이 아니거나 내용이 깨졌어요/],
    ['새 버전의 파일', '{"format":"baccarat-scoreboard","v":2,"shoes":[]}', /더 새로운 버전의 앱에서 만든 파일/],
  ])('%s: 이유를 알리고 아무것도 바꾸지 않는다', async (_, text, message) => {
    const { user, currentShoes } = show({ shoes: shoes() })
    await ready()
    await pick(user, text)
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(3)
    // 알맞은 파일을 고르면 앞의 안내는 사라진다.
    await pick(user, shoesToJson(shoes()))
    await screen.findByRole('dialog')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('100MB가 넘는 파일(영상 오선택)은 읽지 않고 잘못된 파일로 알린다', async () => {
    const { user, currentShoes } = show({ shoes: shoes() })
    await ready()
    const huge = jsonFile('{}')
    Object.defineProperty(huge, 'size', { value: 100 * 1024 * 1024 + 1 })
    const text = vi.spyOn(huge, 'text')
    await user.upload(input(), huge)
    expect((await screen.findByRole('alert')).textContent).toMatch(/JSON 파일이 아니거나 내용이 깨졌어요/)
    // 읽다가 앱이 멈추지 않도록 읽기 자체를 건너뛴다.
    expect(text).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(3)

    // 비교가 뒤집히지 않았는지 경계도 본다: 딱 100MB는 읽는다.
    const edge = jsonFile(shoesToJson([shoeOf('B', { id: '00000000-0000-4000-8000-000000000009' })]))
    Object.defineProperty(edge, 'size', { value: 100 * 1024 * 1024 })
    await user.upload(input(), edge)
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('저장하지 못하면 바뀐 것이 없다고 알리고, 다시 누를 수 있게 초점을 돌려준다', async () => {
    const { user, services } = show()
    let fail = () => {}
    services.shoes.importShoes = () => new Promise((_, reject) => (fail = () => reject(new Error('quota'))))
    await screen.findByText('내보낼 슈가 없어요.')
    await pick(user, shoesToJson(shoes()))
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: '가져오기' })
    await user.click(confirm)
    act(() => (document.activeElement as HTMLElement).blur())
    await act(async () => fail())
    await waitFor(() => expect(document.activeElement).toBe(confirm))
    expect(screen.getByRole('alert').textContent).toContain('바뀐 기록은 없어요')
  })

  it('로그인한 상태면 서버에도 저장된다고 알린다', async () => {
    const { user } = show({ account: { status: 'signed-in', email: 'me@example.com' } })
    await screen.findByText('내보낼 슈가 없어요.')
    await pick(user, shoesToJson(shoes()))
    expect(within(await screen.findByRole('dialog')).getByText(/서버에도 저장돼요/)).toBeTruthy()
  })

  it('기록 권한이 없는 탭에서는 막고, 안드로이드 앱에서는 파일 형식 제한으로 .json이 막히지 않게 한다', async () => {
    const { user } = show({ shoes: shoes(), device: { isWriter: false } })
    await ready()
    expect(button('백업 가져오기').disabled).toBe(true)
    expect(screen.getByText('다른 탭에서 기록 중이라 이 탭에서는 가져올 수 없어요.')).toBeTruthy()
    expect(input().getAttribute('accept')).toBe('.json,application/json')
    await user.click(button('여기서 기록하기'))
    expect(button('백업 가져오기').disabled).toBe(false)
    cleanup()

    show({ android: {} })
    await screen.findByText('내보낼 슈가 없어요.')
    expect(input().getAttribute('accept')).toBeNull()
  })

  it('파일을 읽지 못하면 손상이 아니라 읽기 실패로 알리고, 버전이 빠진 깨진 파일은 미래 버전으로 오해하지 않는다', async () => {
    const { user } = show({ shoes: shoes() })
    await ready()
    const unreadable = new File(['{}'], 'backup.json', { type: 'application/json' })
    vi.spyOn(unreadable, 'text').mockRejectedValueOnce(new DOMException('unreadable', 'NotReadableError'))
    await user.upload(input(), unreadable)
    expect((await screen.findByRole('alert')).textContent).toContain('가져오지 못했어요')

    await pick(user, '{"format":"baccarat-scoreboard","shoes":[]}')
    expect((await screen.findByRole('alert')).textContent).toMatch(/JSON 파일이 아니거나 내용이 깨졌어요/)
  })

  it('기기에 저장하지 못한 판이 메모리에만 있어도 그 백업 파일을 기기 저장소로 가져올 수 있다', async () => {
    const unsaved = shoeOf('BBB', { id: '00000000-0000-4000-8000-000000000099' })
    const { user, currentShoes } = show({ shoes: [], recorder: { shoe: unsaved }, device: { saveState: 'failed' } })
    await ready()
    await pick(user, shoesToJson([unsaved]))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('새로 넣을 슈: 1개')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: '가져오기' }))
    expect(currentShoes()).toHaveLength(1)
  })
})

describe('기기 기록 삭제', () => {
  it('로그인한 상태면 서버 기록은 남는다고 먼저 알린다', async () => {
    const notice = /서버에 저장된 기록은 남아 있어서 다시 동기화하면/
    const { user } = show({ shoes: shoes() })
    await ready()
    await user.click(button('기기 기록 삭제'))
    expect(screen.queryByText(notice)).toBeNull()
    cleanup()
    const signedIn = show({ shoes: shoes(), account: { status: 'signed-in', email: 'me@example.com' } })
    await ready()
    await signedIn.user.click(button('기기 기록 삭제'))
    expect(screen.getByText(notice)).toBeTruthy()
    expect(screen.queryByText(/아직 서버에 올리지 않은/)).toBeNull()
  })

  it.each(['signed-in', 'expired'] as const)('%s: 아직 올리지 않은 변경이 있으면 그것은 서버에도 없다고 알린다', async (status) => {
    const { user } = show({ shoes: shoes(), account: { status, email: 'me@example.com' }, sync: { state: 'off', pendingCount: 2 } })
    await ready()
    await user.click(button('기기 기록 삭제'))
    expect(screen.getByText(/아직 서버에 올리지 않은 변경 2개는 서버에도 없어서 되돌릴 수 없어요/)).toBeTruthy()
  })

  it('삭제할 슈 수와 되돌릴 수 없음을 보여 주고 확인해야 지운다', async () => {
    const { user, currentShoes, settings } = show({ shoes: shoes(), settings: { markStyle: 'hanzi' } })
    await ready()
    await user.click(button('기기 기록 삭제'))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('슈 3개')
    expect(dialog.textContent).toContain('되돌릴 수 없어요')
    await user.click(within(dialog).getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(3)

    await user.click(button('기기 기록 삭제'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }))
    expect(currentShoes()).toHaveLength(0)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('기기 기록을 삭제했어요')).toBeTruthy()
    expect(settings.getSnapshot()).toMatchObject({ markStyle: 'hanzi', locale: 'ko' })
    expect(await screen.findByText('내보낼 슈가 없어요.')).toBeTruthy()
  })

  it('실패하면 지워진 것처럼 보이지 않고, 다시 누를 수 있게 초점을 돌려준다', async () => {
    const { user, services, currentShoes } = show({ shoes: shoes() })
    let fail = () => {}
    services.clearDevice = () => new Promise((_, reject) => (fail = () => reject(new Error('quota'))))
    await ready()
    await user.click(button('기기 기록 삭제'))
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' })
    await user.click(confirm)
    // 브라우저는 막힌 버튼에서 초점을 뺀다.
    act(() => (document.activeElement as HTMLElement).blur())
    await act(async () => fail())
    await waitFor(() => expect(document.activeElement).toBe(confirm))
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toContain('삭제하지 못했어요')
    expect(screen.queryByText('기기 기록을 삭제했어요')).toBeNull()
    expect(currentShoes()).toHaveLength(3)
  })

  it('기록 권한이 없는 탭에서는 막는다', async () => {
    const { user } = show({ shoes: shoes(), device: { isWriter: false } })
    await ready()
    expect(button('기기 기록 삭제').disabled).toBe(true)
    expect(screen.getByText('다른 탭에서 기록 중이라 이 탭에서는 삭제할 수 없어요.')).toBeTruthy()
    await user.click(button('여기서 기록하기'))
    expect(button('기기 기록 삭제').disabled).toBe(false)
  })
})

describe('링크', () => {
  it('계정, 안내와 약관, 개인정보처리방침으로 가고 화면 연결로 가는 링크는 두지 않는다', () => {
    show()
    const list = screen.getByRole('navigation', { name: '안내와 계정' })
    expect(within(list).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/account', '/about', '/terms', '/privacy'])
    expect(document.querySelector('a[href="/capture"]')).toBeNull()
  })
})
