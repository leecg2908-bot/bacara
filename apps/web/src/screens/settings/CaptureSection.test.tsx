// @vitest-environment jsdom
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { Calibration } from '@scoreboard/vision'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { PROFILE_ID, boardOf, createFakeScreen } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { createServices } from '../../state/createServices.ts'
import { createFakeChannels, createFakeLocks, until } from '../../state/testing/fakes.ts'
import type { Services } from '../../state/types.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureSection } from './CaptureSection.tsx'

const disposers: Array<() => void> = []
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const dispose of disposers.splice(0)) dispose()
})

const NAME = SCREEN_PROFILES[0]?.name
const REGION = { x: 0.1, y: 0.6, width: 0.5, height: 0.2 }
/** 기기 시간대로 올해 12월 day일 14시 5분에 저장한 영역. 올해가 아니면 연도가 함께 나온다. */
const saved = (id: string, day: number, width: number, height: number, profileId = PROFILE_ID): Calibration => ({
  id,
  profileId,
  region: REGION,
  sourceSize: { width, height },
  savedAt: new Date(new Date().getFullYear(), 11, day, 14, 5).getTime(),
})
const three = () => [saved('newest', 23, 1600, 900), saved('removed-profile', 22, 1024, 1366, 'old-profile'), saved('oldest', 21, 1024, 768)]

function show(services: Services) {
  render(
    <ServicesContext value={services}>
      <ToastProvider>
        <CaptureSection />
      </ToastProvider>
    </ServicesContext>,
  )
  return userEvent.setup()
}
const section = () => screen.queryByRole('region', { name: '자동 인식' })
const title = () => screen.getByRole('heading', { level: 3, name: '저장된 화면 영역' })
const rows = () => within(screen.getByRole('list', { name: '저장된 화면 영역' })).getAllByRole('listitem').map((row) => row.textContent)
const removeButton = (area: string) => screen.getByRole('button', { name: `${area} 영역 삭제` })

/** 화면 공유만 흉내 내고 저장소와 자동 인식은 진짜로 만든다. */
async function realServices() {
  const share = createFakeScreen()
  const services = await createServices({
    dbName: 'capture-section',
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    fetch: async () => new Response('{"disabled":[]}'),
    env: { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} },
    openScreen: share.open,
  })
  disposers.push(services.dispose)
  /** 1600×900 화면을 새로 고르고, 로드 판을 찾은 뒤에 멈춘 단계 */
  const connect = async () => {
    services.capture.stop()
    await services.capture.selectScreen(PROFILE_ID)
    share.frame(boardOf('BPP'))
    await until(() => services.capture.getSnapshot().region !== undefined)
    for (let count = 0; count < 5; count += 1) share.frame(boardOf('BPP'))
    return services.capture.getSnapshot().state
  }
  return { services, connect }
}

describe('확인 요청 소리', () => {
  it('처음에는 꺼져 있고 키보드나 클릭으로 켜고 끈다', async () => {
    const { services, settings } = fakeServices()
    const user = show(services)
    const sound = screen.getByRole('switch', { name: '확인 요청 소리' })
    expect(sound.getAttribute('aria-checked')).toBe('false')
    sound.focus()
    await user.keyboard(' ')
    expect(settings.getSnapshot().holdSound).toBe(true)
    expect(sound.getAttribute('aria-checked')).toBe('true')
    await user.click(sound)
    expect(settings.getSnapshot().holdSound).toBe(false)
  })
})

describe('저장된 화면 영역', () => {
  it('없으면 언제 저장되는지 알린다', () => {
    show(fakeServices().services)
    expect(within(section()!).getByText('저장된 영역이 없어요. 화면을 처음 연결할 때 저장돼요.')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('프로필 이름과 크기, 저장한 때를 보여 주고, 앱에서 빠진 프로필은 ID로 부른다', () => {
    show(fakeServices({ calibrations: three() }).services)
    expect(rows()).toEqual([
      `${NAME}1600×900 화면, 12월 23일 14:05 저장삭제`,
      'old-profile1024×1366 화면, 12월 22일 14:05 저장삭제',
      `${NAME}1024×768 화면, 12월 21일 14:05 저장삭제`,
    ])
    expect(screen.getByText('지우면 다음 연결 때 로드 위치를 다시 맞춰요.')).toBeTruthy()
  })

  it('지우면 목록에서 빼고 알리며, 되돌리면 저장한 때와 차례까지 그대로 다시 저장한다', async () => {
    const { services } = fakeServices({ calibrations: three() })
    const before = services.calibrations.getSnapshot()
    const user = show(services)
    await user.click(removeButton(`${NAME} 1600×900`))
    expect(services.calibrations.getSnapshot().map((area) => area.id)).toEqual(['removed-profile', 'oldest'])
    expect(rows()).toHaveLength(2)
    expect(screen.getByRole('status').textContent).toContain('저장된 영역을 삭제했어요')

    await user.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(rows()).toHaveLength(3)
    expect(rows()[0]).toContain('1600×900')
    expect(services.calibrations.getSnapshot()[0]).toMatchObject({ profileId: PROFILE_ID, region: REGION, sourceSize: { width: 1600, height: 900 } })
    await user.click(removeButton('old-profile 1024×1366'))
    await user.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(services.calibrations.getSnapshot()).toEqual(before)
  })

  it('여러 영역을 지우면 알림마다 어느 영역인지 알 수 있다', async () => {
    const user = show(fakeServices({ calibrations: three() }).services)
    await user.click(removeButton(`${NAME} 1600×900`))
    await user.click(removeButton('old-profile 1024×1366'))
    expect(screen.getByText(`저장된 영역을 삭제했어요: ${NAME} 1600×900`)).toBeTruthy()
    expect(screen.getByText('저장된 영역을 삭제했어요: old-profile 1024×1366')).toBeTruthy()
  })

  it('되돌린 영역을 저장하지 못하면 알린다', async () => {
    const { services } = fakeServices({ calibrations: three() })
    vi.spyOn(services.calibrations, 'restore').mockRejectedValueOnce(new Error('quota'))
    const user = show(services)
    await user.click(removeButton(`${NAME} 1600×900`))
    await user.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(screen.getByRole('status').textContent).toBe('되돌린 영역을 저장하지 못했어요. 창을 닫으면 사라져요.')
  })

  it('지운 뒤 초점은 다음 삭제 버튼으로, 뒤에 남은 것이 없거나 되돌리면 목록 제목으로 간다', async () => {
    const user = show(fakeServices({ calibrations: three() }).services)
    await user.click(removeButton(`${NAME} 1600×900`))
    expect(document.activeElement).toBe(removeButton('old-profile 1024×1366'))
    await user.click(removeButton('old-profile 1024×1366'))
    expect(document.activeElement).toBe(removeButton(`${NAME} 1024×768`))
    await user.click(removeButton(`${NAME} 1024×768`))
    expect(document.activeElement).toBe(title())
    act(() => title().blur())
    await user.click(screen.getAllByRole('button', { name: '되돌리기' }).at(-1)!)
    expect(document.activeElement).toBe(title())
  })

  it('키보드로 지우면 되돌리기로, 거기서 떠나면 다음 삭제 버튼으로 간다. Enter를 누르고 있어도 한 번만 지운다', async () => {
    const { services } = fakeServices({ calibrations: three() })
    const user = show(services)
    removeButton(`${NAME} 1600×900`).focus()
    await user.keyboard('{Enter>4/}')
    expect(rows()).toHaveLength(2)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '되돌리기' }))
    await user.tab()
    expect(document.activeElement).toBe(removeButton('old-profile 1024×1366'))
    await user.keyboard('{Enter}')
    expect(rows()).toHaveLength(1)
  })

  it('두 번 클릭해도 그 자리로 올라온 다음 영역까지 지우지 않는다', async () => {
    const { services } = fakeServices({ calibrations: three() })
    const user = show(services)
    await user.click(removeButton(`${NAME} 1600×900`))
    // 브라우저는 같은 자리를 잇달아 누르면 그사이 줄이 바뀌어도 두 번째 클릭으로 센다.
    await act(async () => void fireEvent.click(removeButton('old-profile 1024×1366'), { detail: 2 }))
    expect(rows()).toHaveLength(2)
    await user.click(removeButton('old-profile 1024×1366'))
    expect(rows()).toHaveLength(1)
  })

  it('지우지 못한 영역은 남겨서 다시 시도할 수 있게 한다', async () => {
    const { services } = await realServices()
    await services.calibrations.save(saved('', 1, 1024, 768))
    await services.calibrations.save(saved('', 1, 1600, 900))
    const user = show(services)
    const broken = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await user.click(removeButton(`${NAME} 1600×900`))
    expect((await screen.findByRole('alert')).textContent).toBe('영역을 삭제하지 못했어요. 다시 시도해 주세요.')
    expect(rows()).toHaveLength(2)
    expect(document.activeElement).toBe(removeButton(`${NAME} 1600×900`))
    expect(screen.queryByText(/^저장된 영역을 삭제했어요/)).toBeNull()

    // 다른 영역을 지워도 지우지 못한 영역은 그대로 보인다.
    broken.mockRestore()
    await user.click(removeButton(`${NAME} 1024×768`))
    expect(await screen.findByText(`저장된 영역을 삭제했어요: ${NAME} 1024×768`)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(rows()).toHaveLength(1)
    await user.click(removeButton(`${NAME} 1600×900`))
    expect(await screen.findByText('저장된 영역이 없어요. 화면을 처음 연결할 때 저장돼요.')).toBeTruthy()
  })

  it('지우면 다음 연결에서 로드 위치를 다시 맞추고, 되돌리면 결과 확인부터 시작한다', async () => {
    const { services, connect } = await realServices()
    expect(await connect()).toBe('calibrating')
    services.capture.confirmRegion()
    expect(await connect()).toBe('syncing')

    const user = show(services)
    await user.click(removeButton(`${NAME} 1600×900`))
    const undo = await screen.findByRole('button', { name: '되돌리기' })
    expect(await act(connect)).toBe('calibrating')
    await user.click(undo)
    expect(await act(connect)).toBe('syncing')
  })
})

describe('지원하지 않는 기기', () => {
  it('저장된 영역이 없으면 숨긴다', () => {
    show(fakeServices({ device: { canCapture: false } }).services)
    expect(section()).toBeNull()
  })

  it('저장된 영역이 있으면 쓸 수 없는 소리는 빼고 목록만 보여 주며, 마지막 영역을 지워도 초점을 잃지 않는다', async () => {
    const user = show(fakeServices({ device: { canCapture: false }, calibrations: [saved('only', 23, 1600, 900)] }).services)
    expect(rows()).toHaveLength(1)
    expect(screen.queryByRole('switch')).toBeNull()
    await user.click(removeButton(`${NAME} 1600×900`))
    expect(document.activeElement).toBe(title())
    await user.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(rows()).toHaveLength(1)
  })
})

it.each([
  {
    locale: 'ko', heading: '자동 인식', sound: '확인 요청 소리', row: `${NAME}1600×900 화면, 12월 23일 14:05 저장삭제`,
    remove: `${NAME} 1600×900 영역 삭제`, done: `저장된 영역을 삭제했어요: ${NAME} 1600×900되돌리기`, empty: '저장된 영역이 없어요. 화면을 처음 연결할 때 저장돼요.',
  },
  {
    locale: 'en', heading: 'Screen reading', sound: 'Sound when a check is needed', row: `${NAME}1600×900 screen, saved Dec 23, 14:05Delete`,
    remove: `Delete the 1600×900 area for ${NAME}`, done: `Saved area deleted: ${NAME} 1600×900Undo`, empty: 'No saved areas. One is saved when you first connect a screen.',
  },
  {
    locale: 'zh-Hans', heading: '自动识别', sound: '需要确认时发声', row: `${NAME}1600×900 画面，12月23日 14:05 保存删除`,
    remove: `删除 ${NAME} 1600×900 区域`, done: `已删除保存的区域：${NAME} 1600×900撤销`, empty: '没有已保存的区域。首次连接画面时会保存。',
  },
] as const)('$locale로 보여 준다', async ({ locale, heading, sound, row, remove, done, empty }) => {
  const user = show(fakeServices({ settings: { locale }, calibrations: [saved('only', 23, 1600, 900)] }).services)
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(heading)
  expect(screen.getByRole('switch', { name: sound })).toBeTruthy()
  expect(screen.getByRole('listitem').textContent).toBe(row)
  await user.click(screen.getByRole('button', { name: remove }))
  expect(screen.getByRole('status').textContent).toBe(done)
  expect(screen.getByText(empty)).toBeTruthy()
})
