// @vitest-environment jsdom
// 화면 공유와 Worker만 가짜로 두고, 실제 자동 인식 상태와 기록기로 처음부터 끝까지 이어 본다.
import type { Round } from '@scoreboard/core'
import { toCode, winnersOf } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { boardOf, createFakeScreen } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { createServices } from '../../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer } from '../../state/testing/fakes.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { CaptureScreen } from './CaptureScreen.tsx'

const SAMPLE = 'BPPPBPPPPPBPPBBPBPBBPB'
const running: Array<{ dispose(): void }> = []
const codeOf = (rounds: readonly Round[]) => toCode(rounds.map((round) => round.winner))

beforeEach(() => {
  window.history.replaceState(null, '', '/capture')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  for (const services of running.splice(0)) services.dispose()
  vi.restoreAllMocks()
})

/** mine은 연결하기 전에 손으로 입력해 둔 판 */
async function open(mine = '', isApp = false) {
  const shared = createFakeScreen()
  const services = await createServices({
    dbName: 't',
    indexedDB: new IDBFactory(),
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: createManualTimer().schedule,
    fetch: async () => new Response('{}', { status: 503 }),
    env: {
      navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    openScreen: shared.open,
    createAndroidApp: isApp ? async () => ({ ...fakeServices({ android: {} }).services.android!, openScreen: shared.open }) : undefined,
  })
  running.push(services)
  for (const winner of winnersOf(mine)) services.recorder.record({ winner, playerPair: false, bankerPair: false })
  const show = () =>
    render(
      <ServicesContext value={services}>
        <ToastProvider>
          <CaptureScreen />
        </ToastProvider>
      </ServicesContext>,
    )
  return {
    services,
    shared,
    show,
    user: userEvent.setup(),
    record: () => codeOf(services.recorder.getSnapshot().shoe?.rounds ?? []),
    /** 같은 화면이 몇 장 이어서 들어온다. */
    frames: (code: string, count = 4) =>
      act(async () => {
        for (let index = 0; index < count; index += 1) {
          shared.frame(boardOf(code))
          await Promise.resolve()
        }
      }),
  }
}
const press = (name: string) => screen.findByRole('button', { name })

/** 화면을 고르고 위치를 맞춰 결과 확인까지 간다. */
async function openCheck(code: string, mine = '') {
  const opened = await open(mine)
  opened.show()
  await opened.user.click(await press('화면 선택'))
  await opened.frames(code)
  await opened.user.click(await press('이 위치로 결과 확인'))
  await opened.frames(code)
  return opened
}

it('슈 중간에 연결하면 읽은 판을 보여 주고, 시작한 뒤에만 화면과 같은 순서로 기록한다', async () => {
  const { user, record, services } = await openCheck(SAMPLE)
  expect(screen.getByText('화면에서 22판을 읽었어요')).toBeTruthy()
  expect(record()).toBe('')

  await user.click(await press('자동 기록 시작'))
  expect(await screen.findByText('자동 기록을 시작했어요')).toBeTruthy()
  expect(record()).toBe(SAMPLE)
  expect(services.capture.getSnapshot().state).toBe('tracking')
  expect(window.location.pathname).toBe('/')
})

describe('지금 슈와 다른 화면', () => {
  it('고르기 전에는 바꾸지 않고, 화면대로 바꾼 것은 한 번에 되돌린다', async () => {
    const { user, frames, record } = await openCheck('BPPB', 'PPP')
    await frames('BPPB', 8)
    expect(screen.getByText('지금 슈의 3판과 화면이 달라요. 어떻게 할지 골라 주세요.')).toBeTruthy()
    expect(record()).toBe('PPP')

    await user.click(await press('지금 슈를 화면대로 바꾸기'))
    await screen.findByText('지금 슈를 화면대로 바꾸고 자동 기록을 시작했어요')
    expect(record()).toBe('BPPB')
    await user.click(await press('되돌리기'))
    expect(record()).toBe('PPP')
  })

  it('바꾼 뒤 새 판이 자동으로 더해져도 되돌리면 바꾸기 전으로 돌아간다', async () => {
    const { user, frames, record } = await openCheck('BPPB', 'PPP')
    await user.click(await press('지금 슈를 화면대로 바꾸기'))
    await frames('BPPBP')
    expect(record()).toBe('BPPBP')
    await user.click(await press('되돌리기'))
    expect(record()).toBe('PPP')
  })

  it('바꾼 뒤 다른 슈로 넘어갔으면 되돌리기가 그 슈를 건드리지 않는다', async () => {
    const { user, services, record } = await openCheck('BPPB', 'PPP')
    await user.click(await press('지금 슈를 화면대로 바꾸기'))
    await act(async () => void (await services.recorder.startNewShoe()))
    services.recorder.record({ winner: 'banker', playerPair: false, bankerPair: false })
    await user.click(await press('되돌리기'))
    expect(record()).toBe('B')
  })

  it('새 슈로 시작하면 지금 슈는 닫아 두고 화면의 판으로 새 슈를 만든다', async () => {
    const { user, services } = await openCheck('BPPB', 'PPP')
    await user.click(await press('새 슈로 시작'))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(services.capture.getSnapshot().state).toBe('tracking')
    await waitFor(async () => {
      const shoes = await services.shoes.list()
      expect(shoes.map((shoe) => `${shoe.status} ${codeOf(shoe.rounds)}`)).toEqual(['active BPPB', 'closed PPP'])
    })
  })
})

it('같은 화면을 두 번째로 연결하면 위치 맞추기를 건너뛰고 결과 확인부터 시작한다', async () => {
  const { show, user, frames, services } = await openCheck('BPP')
  cleanup()
  await waitFor(() => expect(services.capture.getSnapshot().state).toBe('idle'))

  show()
  await user.click(await press('화면 선택'))
  await frames('BPP')
  expect(await screen.findByRole('heading', { name: '읽은 결과를 확인해 주세요' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '이 위치로 결과 확인' })).toBeNull()
})

it('검은 화면이 이어지면 위치 맞추기로 넘어가지 않고, 다른 화면을 고르면 이어 간다', async () => {
  const { show, user, frames, shared } = await open()
  show()
  await user.click(await press('화면 선택'))
  act(() => {
    for (let index = 0; index < 3; index += 1) shared.frame(null, true)
  })
  expect((await screen.findByRole('alert')).textContent).toContain('이 화면은 읽을 수 없어요. 수동으로 입력해 주세요')
  expect(screen.queryByRole('button', { name: '이 위치로 결과 확인' })).toBeNull()

  await user.click(await press('다른 화면 선택'))
  await frames('BPP')
  expect(screen.getByText('로드 판이 읽혀요')).toBeTruthy()
  expect(shared.stopped).toBe(1)
})

it('화면 공유가 끝나면 이유를 알리고 처음 단계로 돌아간다', async () => {
  const { shared } = await openCheck('BPP')
  act(() => shared.end('user'))
  expect(screen.getByRole('alert').textContent).toContain('화면 공유가 끝났어요.')
  expect(await press('화면 선택')).toBeTruthy()
})

describe('안드로이드', () => {
  it('앱이 화면을 가리는 동안에는 라이브 앱으로 보내고, 라이브 화면을 받은 뒤에는 앱에서도 맞추고 시작할 수 있다', async () => {
    const { show, user, frames, shared, services, record } = await open('', true)
    const cover = () => act(async () => shared.cover())
    show()
    await user.click(await press('화면 선택'))
    // 첫 장면이 오기 전에도, 앱만 찍힌 장면이 온 뒤에도 같은 안내다.
    expect(await press('라이브 앱으로 이동')).toBeTruthy()
    await cover()
    expect(await press('라이브 앱으로 이동')).toBeTruthy()
    expect(shared.searches).toBe(0)

    await frames('BPPB')
    await user.click(await press('이 위치로 결과 확인'))
    await frames('BPPB')
    await user.click(await press('자동 기록 시작'))
    expect(record()).toBe('BPPB')

    // 기록하다가 앱을 열면 멈추고, 위치를 다시 맞추려면 라이브 화면부터 받아야 한다.
    await cover()
    expect(screen.getByRole('heading', { name: '잠시 멈췄어요' })).toBeTruthy()
    await user.click(await press('위치 다시 맞추기'))
    await cover()
    expect(await press('라이브 앱으로 이동')).toBeTruthy()
    await frames('BPPB')
    expect(await press('이 위치로 결과 확인')).toBeTruthy()
    expect(services.capture.getSnapshot().state).toBe('calibrating')
  })
})
