// @vitest-environment jsdom
// P3-S8-V 떠 있는 창 연결점 검증. 화면 공유와 브라우저의 창만 가짜로 두고 실제 데이터 계층과 앱 전체를 연결한다.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildAskRoad, buildShoeStats } from '../../packages/core/src/index.ts'
import { boardOf } from '../../apps/web/src/capture/testing/fakeScreen.ts'
import { neededBy, openApp, startRecording, useCaptureApp } from './captureApp.ts'

useCaptureApp()
const needs = neededBy('floating-window')

/** 떠 있는 창 대신 쓴다. iframe은 본 문서와 다른 window와 document를 가진다. */
let frame: HTMLIFrameElement
beforeEach(() => {
  frame = document.body.appendChild(document.createElement('iframe'))
  window.documentPictureInPicture = { requestWindow: async () => frame.contentWindow! }
})
afterEach(() => {
  frame.remove()
  Reflect.deleteProperty(window, 'documentPictureInPicture')
})

async function openFloating(options: Parameters<typeof openApp>[1] = {}) {
  const app = await openApp('/', options)
  await app.user.click(await screen.findByRole('button', { name: '떠 있는 창 열기' }))
  const target = frame.contentDocument!
  return { ...app, floating: within(target.body), target, pointer: userEvent.setup({ document: target }) }
}

describe('Field Coverage', () => {
  it('capture_session: 멈추거나 끊긴 이유까지 실제 상태에서 온다', async () => {
    // 뒤의 것은 안드로이드 창만 읽는다.
    expect(needs('capture_session')).toEqual(['state', 'holdReason', 'lostReason', 'isCovered', 'isBlack', 'sourceSize', 'region', 'isHandPlaced', 'board', 'candidates', 'problem', 'tiePlan', 'relation'])
    const app = await openFloating()
    await startRecording(app, 'BPP')
    expect(app.floating.getByRole('button', { name: /^자동 기록 중 3판/ })).toBeTruthy()
    // 한꺼번에 네 판이 늘면 빠진 판의 순서를 알 수 없어 바로 멈춘다.
    await app.frames('BPPBPBB')
    expect(app.services.capture.getSnapshot()).toMatchObject({ state: 'hold', holdReason: 'gap-too-large' })
    expect(app.floating.getByRole('button', { name: /^확인이 필요해요 3판/ })).toBeTruthy()
    act(() => app.shared.end('user'))
    expect(app.services.capture.getSnapshot()).toMatchObject({ state: 'lost', lostReason: 'user' })
    expect(app.floating.getByRole('button', { name: /^화면 연결이 끊겼어요 3판/ })).toBeTruthy()
  })

  it('ask_road, shoe_stats, rounds: 저장소에서 다시 읽은 판으로 계산한 것과 같게 보여 준다', async () => {
    expect([needs('ask_road'), needs('shoe_stats'), needs('rounds')]).toEqual([
      ['banker', 'player'],
      ['roundCount', 'recentRounds'],
      ['id', 'winner', 'playerPair', 'bankerPair'],
    ])
    const { services, floating, target } = await openFloating({ mine: 'BPPTBBPB' })
    act(() => void services.recorder.record({ winner: 'player', playerPair: true, bankerPair: false }))
    await waitFor(() => expect(services.device.getSnapshot().saveState).toBe('saved'))
    const { rounds } = (await services.shoes.getActive())!
    for (const field of needs('rounds')) expect(rounds[0]).toHaveProperty(field)
    const stats = buildShoeStats(rounds)
    for (const field of needs('shoe_stats')) expect(stats).toHaveProperty(field)
    const ask = buildAskRoad(rounds)
    for (const field of needs('ask_road')) expect(ask).toHaveProperty(field)

    expect(floating.getByRole('button', { name: new RegExp(`${stats.roundCount}판`) })).toBeTruthy()
    const names = { banker: '뱅커', player: '플레이어', tie: '타이' }
    const recent = floating.getByRole('img', { name: /^최근 결과/ }).getAttribute('aria-label')
    expect(recent).toContain(stats.recentRounds.map((round) => names[round.winner]).join(', '))
    // 기록판에 같은 계산으로 그린 것과 글자까지 같다.
    const rows = (root: ParentNode) => [...root.querySelectorAll('.ask-row')].map((row) => row.getAttribute('aria-label'))
    expect(rows(target)).toHaveLength(2)
    expect(rows(target)).toEqual(rows(document.getElementById('content')!))
  })

  it('device_status와 settings', async () => {
    expect(needs('device_status')).toEqual(['saveState', 'isWriter', 'platform'])
    expect(needs('settings')).toEqual(['markStyle', 'haptics', 'leftHanded', 'shortcutsEnabled'])
    const { services, target } = await openFloating({ mine: 'B' })
    expect(services.device.getSnapshot()).toMatchObject({ isWriter: true, platform: 'desktop-web' })
    expect(services.device.getSnapshot()).toHaveProperty('saveState')
    const text = () => target.querySelector('.float-beads text')?.textContent
    const order = () => [...target.querySelectorAll('.float-input button')].map((item) => item.className.includes('float-undo'))
    expect([text(), order()]).toEqual(['B', [false, false, false, true]])
    await act(() => services.settings.update({ markStyle: 'hanzi', leftHanded: true }))
    expect([text(), order()]).toEqual(['庄', [true, false, false, false]])
  })
})

describe('Navigation', () => {
  it('float_status → /: 확인할 것이 있으면 확인 요청까지 연다', async () => {
    const app = await openFloating()
    await startRecording(app, 'BPP')
    await app.user.click(screen.getAllByRole('link', { name: '설정' })[0]!)
    expect(window.location.pathname).toBe('/settings')
    await app.pointer.click(app.floating.getByRole('button', { name: /^자동 기록 중/ }))
    expect(window.location.pathname + window.location.search).toBe('/')

    await app.user.click(screen.getAllByRole('link', { name: '설정' })[0]!)
    for (let index = 0; index < 4; index += 1) await act(async () => app.shared.frame(boardOf('BPPBPBB')))
    await app.pointer.click(app.floating.getByRole('button', { name: /^확인이 필요해요/ }))
    expect(window.location.pathname + window.location.search).toBe('/?review=1')
    expect(await screen.findByRole('dialog', { name: '확인이 필요해요' })).toBeTruthy()
  })
})

it('공통 컴포넌트: ask_road_rows, result_buttons, capture_status', async () => {
  const { floating, target, pointer, recorded } = await openFloating()
  expect(target.querySelectorAll('.ask-row')).toHaveLength(2)
  expect(target.querySelector('.capture-status')?.textContent).toBe('수동 입력 중')
  for (const name of ['플레이어', '타이', '뱅커']) await pointer.click(floating.getByRole('button', { name }))
  expect(recorded()).toBe('PTB')
})
