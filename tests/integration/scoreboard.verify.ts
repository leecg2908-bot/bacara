// @vitest-environment jsdom
// P2-S1-V, P3-S1-V 기록판 연결점 검증. 실제 데이터 계층(createServices)과 앱 전체를 연결해 확인한다.
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { features } from '../../apps/web/src/features.ts'
import { dictionaries } from '../../apps/web/src/i18n/dictionary.ts'
import { createServices, type ServicesOptions } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'
import { buildAskRoad, buildRoads, buildShoeStats } from '../../packages/core/src/index.ts'
import { openApp, startRecording, useCaptureApp } from './captureApp.ts'

const yaml = <T>(path: string) => parse(readFileSync(`${process.cwd()}/${path}`, 'utf8')) as T
const spec = yaml<{
  data_requirements: { resource: string; needs: string[] }[]
  connections: { dialogs: string[]; shared_components: string[] }
}>('specs/screens/scoreboard.yaml')
const resources = yaml<{ resources: Record<string, { fields: Record<string, unknown> }> }>('specs/domain/resources.yaml').resources

const B = { winner: 'banker', playerPair: false, bankerPair: true } as const
const opened: { dispose(): void }[] = []

/** 화면 연결과 떠 있는 창을 모두 지원하는 PC 브라우저 */
async function services(options: ServicesOptions = {}) {
  const made = await createServices({
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    env: {
      navigator: { onLine: true, userAgent: 'Mozilla/5.0 (Macintosh)', mediaDevices: { getDisplayMedia: () => {} } },
      documentPictureInPicture: {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    ...options,
  })
  opened.push(made)
  return made
}

async function show({ accepted = true, ...options }: ServicesOptions & { accepted?: boolean } = {}) {
  const made = await services(options)
  if (accepted) await made.settings.update({ onboardingAcceptedAt: 1 }).catch(() => {})
  render(createElement(ServicesContext, { value: made }, createElement(App)))
  return made
}

const click = (name: string | RegExp, scope: Pick<typeof screen, 'getByRole'> = screen) => fireEvent.click(scope.getByRole('button', { name }))

afterEach(() => {
  cleanup()
  for (const item of opened.splice(0)) item.dispose()
  window.history.replaceState(null, '', '/')
})

describe('Field Coverage', () => {
  const REQUIRED = {
    shoes: ['id', 'title', 'status', 'startedAt'],
    rounds: ['id', 'winner', 'playerPair', 'bankerPair', 'source', 'recordedAt'],
    roads: ['beadPlate', 'bigRoad', 'eye', 'small', 'cockroach'],
    ask_road: ['banker', 'player', 'previewCells'],
    shoe_stats: ['roundCount', 'bankerCount', 'playerCount', 'tieCount', 'bankerPairCount', 'playerPairCount'],
    device_status: ['saveState', 'isWriter', 'canCapture', 'canFloat', 'platform'],
    settings: ['markStyle', 'haptics', 'leftHanded', 'shortcutsEnabled', 'holdSound', 'onboardingAcceptedAt'],
  }

  it.each(Object.entries(REQUIRED))('%s: 화면이 필요한 필드가 리소스 정의와 실제 값에 있다', async (resource, fields) => {
    expect(spec.data_requirements.find((item) => item.resource === resource)?.needs).toEqual(expect.arrayContaining(fields))
    expect(Object.keys(resources[resource]!.fields)).toEqual(expect.arrayContaining(fields))

    const made = await services()
    await made.settings.update({ onboardingAcceptedAt: 1 })
    made.recorder.record(B)
    await waitFor(() => expect(made.device.getSnapshot().saveState).toBe('saved'))
    // 메모리가 아니라 저장소에서 다시 읽은 슈를 쓴다.
    const shoe = (await made.shoes.getActive())!
    const values: Record<string, object> = {
      shoes: shoe,
      rounds: shoe.rounds[0]!,
      roads: buildRoads(shoe.rounds),
      ask_road: buildAskRoad(shoe.rounds),
      shoe_stats: buildShoeStats(shoe.rounds),
      device_status: made.device.getSnapshot(),
      settings: made.settings.getSnapshot(),
    }
    for (const field of fields) expect(values[resource], `${resource}.${field}`).toHaveProperty(field)
  })
})

describe('자동 인식', () => {
  useCaptureApp()

  it('capture_session: 멈춘 이유, 다른 판, 후보가 확인 요청 패널에 나온다', async () => {
    const fields = ['state', 'holdReason', 'lostReason', 'isCovered', 'diff', 'candidates']
    expect(spec.data_requirements.find((item) => item.resource === 'capture_session')?.needs).toEqual(fields)
    expect(Object.keys(resources.capture_session!.fields)).toEqual(expect.arrayContaining(fields))

    const app = await openApp('/')
    await startRecording(app, 'BPP')
    expect(screen.getByText('자동 기록 중')).toBeTruthy()
    await app.frames('BPPBPBB')
    const held = app.services.capture.getSnapshot()
    expect(held).toMatchObject({ state: 'hold', holdReason: 'gap-too-large', candidates: [[...'BPPBPBB'].map((letter) => (letter === 'B' ? 'banker' : 'player'))] })
    expect(held.diff.map(({ index }) => index)).toEqual([3, 4, 5, 6])
    await app.user.click(screen.getByRole('button', { name: '확인하기' }))
    const panel = within(await screen.findByRole('dialog', { name: '확인이 필요해요' }))
    expect(panel.getByRole('heading', { name: '다른 판 4개' })).toBeTruthy()
    expect(panel.getAllByRole('listitem')[0]!.textContent).toBe('4판: 화면 뱅커, 내 기록 없음')
    await app.user.click(panel.getByRole('button', { name: '화면대로 고치기' }))
    expect(app.recorded()).toBe('BPPBPBB')

    act(() => app.shared.end('user'))
    expect(app.services.capture.getSnapshot()).toMatchObject({ state: 'lost', lostReason: 'user' })
    expect(screen.getByRole('region', { name: '자동 인식' }).textContent).toContain('화면 공유가 끝났어요.')
  })

  it('action_bar → /capture', async () => {
    const { user } = await openApp('/')
    await user.click(screen.getByRole('button', { name: '자동 인식 시작' }))
    expect(window.location.pathname).toBe('/capture')
    expect(await screen.findByRole('heading', { level: 1, name: '화면 연결' })).toBeTruthy()
  })

  it('capture_status → /capture: 끊긴 화면을 다시 연결하러 간다', async () => {
    const app = await openApp('/')
    await startRecording(app, 'BPP')
    act(() => app.shared.end('user'))
    await app.user.click(screen.getByRole('link', { name: '다시 연결' }))
    expect(window.location.pathname).toBe('/capture')
    expect(await screen.findByRole('button', { name: '화면 선택' })).toBeTruthy()
  })

  it('action_bar → 떠 있는 창', async () => {
    const frame = document.body.appendChild(document.createElement('iframe'))
    window.documentPictureInPicture = { requestWindow: async () => frame.contentWindow! }
    const { user } = await openApp('/', { mine: 'BP' })
    await user.click(screen.getByRole('button', { name: '떠 있는 창 열기' }))
    expect(within(frame.contentDocument!.body).getByRole('button', { name: /^수동 입력 중 2판/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: '떠 있는 창 닫기' })).toBeTruthy()
    frame.remove()
    Reflect.deleteProperty(window, 'documentPictureInPicture')
  })
})

describe('Navigation', () => {
  it.each([
    ['슈 기록', '/shoes'],
    ['설정', '/settings'],
  ])('main_nav: 메뉴의 %s를 누르면 %s로 간다', async (label, path) => {
    await show()
    click('메뉴 열기')
    const menu = document.querySelector<HTMLElement>('.menu-list')!
    fireEvent.click(within(menu).getByRole('link', { name: label }))
    expect(window.location.pathname).toBe(path)
    expect(await screen.findByRole('heading', { level: 1, name: label })).toBeTruthy()
  })
})

describe('대화상자', () => {
  it('명세의 대화상자는 셋이다', () => expect(spec.connections.dialogs).toEqual(['first_visit', 'edit_round', 'new_shoe']))

  it('first_visit: 처음에 열리고 확인하면 닫힌다', async () => {
    const made = await show({ accepted: false })
    expect(screen.getByRole('dialog', { name: '시작하기 전에' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '닫기' })).toBeNull()
    click(/시작하기$/)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(made.settings.getSnapshot().onboardingAcceptedAt).toBeTypeOf('number')
  })

  it('edit_round: 구슬판에서 열고 닫기와 취소로 닫는다', async () => {
    const made = await show()
    made.recorder.record(B)
    for (const close of ['닫기', '취소']) {
      fireEvent.click(await screen.findByRole('button', { name: '1판 뱅커 고치기' }))
      const dialog = screen.getByRole('dialog', { name: '1판 고치기' })
      click(close, within(dialog))
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  })

  it('new_shoe: 새 슈 버튼으로 열고 취소, 닫기, 확인으로 닫는다', async () => {
    const made = await show()
    made.recorder.record(B)
    await screen.findByText('1판')
    for (const close of ['취소', '닫기', '저장하고 새 슈 시작']) {
      click('새 슈')
      const dialog = screen.getByRole('dialog', { name: '새 슈를 시작할까요?' })
      click(close, within(dialog))
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    await screen.findByText('0판')
  })
})

describe('공통 컴포넌트', () => {
  it('main_nav, legal_footer, road_board, ask_road_rows, result_buttons를 표시한다', async () => {
    await show()
    expect(screen.getAllByRole('navigation', { name: '주 메뉴' }).length).toBeGreaterThan(0)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/about', '/terms', '/privacy'])
    for (const name of ['구슬판', '대로', '대안로', '소로', '갑충로']) expect(screen.getByRole('region', { name })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^다음이 (뱅커|플레이어)면/ })).toHaveLength(2)
    expect([...document.querySelectorAll('.result-buttons button')].map((button) => button.textContent)).toEqual(['P플레이어', 'T타이', 'B뱅커'])
  })

  it('확률 실험은 켜지 않고 만든 앱의 기록판에 나오지 않는다', async () => {
    const made = await show()
    act(() => void made.recorder.record(B))
    await screen.findByText('1판')
    expect(features.prediction).toBe(false)
    expect(screen.queryByText(dictionaries.ko.prediction.title)).toBeNull()
    expect(document.querySelector('input[type=file]')).toBeNull()
  })

  it('save_error: 저장소를 쓸 수 없으면 표시한다', async () => {
    await show({ indexedDB: null, accepted: true })
    // 저장소가 없으면 설정도 메모리에만 남는다.
    click('뱅커')
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('button', { name: '다시 시도' })).toBeTruthy()
    expect(within(alert).getByRole('button', { name: 'JSON 내보내기' })).toBeTruthy()
  })

  it('undo_toast: 새 슈를 시작하면 표시하고 되돌리면 이전 슈로 돌아간다', async () => {
    const made = await show()
    made.recorder.record(B)
    await screen.findByText('1판')
    click('새 슈')
    click('저장하고 새 슈 시작')
    const toast = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('.toast')
      expect(element).not.toBeNull()
      return element!
    })
    click('되돌리기', within(toast))
    await screen.findByText('1판')
  })
})
