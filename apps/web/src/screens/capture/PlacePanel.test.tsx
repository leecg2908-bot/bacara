// @vitest-environment jsdom
import { SCREEN_PROFILES, planTies } from '@scoreboard/vision'
import type { CaptureSession } from '@scoreboard/vision'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { PROFILE_ID, boardOf } from '../../capture/testing/fakeScreen.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { PlacePanel } from './PlacePanel.tsx'

afterEach(cleanup)

const region = { x: 0.2, y: 0.6, width: 0.5, height: 0.25 }
const candidates: CaptureSession['candidates'] = [['banker', 'player', 'player', 'tie']]

function open(capture: Partial<CaptureSession<MediaStream>> = {}) {
  const fake = fakeServices({ capture: { state: 'calibrating', profileId: PROFILE_ID, ...capture } })
  render(
    <ServicesContext value={fake.services}>
      <PlacePanel />
    </ServicesContext>,
  )
  const set = (values: Partial<CaptureSession<MediaStream>>) => act(() => fake.screen.session.set({ ...fake.screen.session.getSnapshot(), ...values }))
  return { ...fake, set, user: userEvent.setup() }
}
const confirm = () => screen.getByRole('button', { name: '이 위치로 결과 확인' }) as HTMLButtonElement

describe('위치 맞추기 안내', () => {
  it('영역을 정하기 전에는 결과 확인으로 넘어가지 못한다', async () => {
    const { user, set, screen: capture } = open()
    expect(confirm().disabled).toBe(true)
    set({ region })
    expect(confirm().disabled).toBe(false)
    await user.click(confirm())
    expect(capture.session.getSnapshot().state).toBe('syncing')
  })

  it('지금 읽은 횟수와 판 수를 보여 주고 읽히는지 알린다', () => {
    open({ region, board: boardOf('BPPT'), candidates })
    expect(screen.getByText('4판 · 뱅커 1 · 플레이어 2 · 타이 1')).toBeTruthy()
    expect(screen.getByText('로드 판이 읽혀요')).toBeTruthy()
  })

  it.each([
    ['unreadable', '집계를 읽지 못했어요'],
    ['too-small', '라이브 창을 키우거나'],
    ['scrolled', '왼쪽 열이 이미 밀려나서'],
    ['too-many-ties', '타이가 나온 자리를 정할 수 없어요'],
    ['no-match', '읽은 결과가 서로 맞지 않아요'],
  ] as const)('%s: 읽지 못한 이유를 알린다', (problem, message) => {
    open({ region, board: { ...boardOf('BPPT'), counts: null }, problem })
    expect(screen.getByText(new RegExp(message))).toBeTruthy()
    expect(screen.queryByText('로드 판이 읽혀요')).toBeNull()
  })

  it('타이의 자리를 다음 단계에서 정할 수 있으면 읽힌다고 알린다', () => {
    const board = boardOf('BTTPTTTBTPTB')
    open({ region, board, problem: 'too-many-ties', tiePlan: planTies(board, SCREEN_PROFILES[0]!)! })
    expect(screen.getByText('로드 판이 읽혀요')).toBeTruthy()
    expect(screen.queryByText(/타이가 나온 자리를 정할 수 없어요/)).toBeNull()
  })

  it('같은 결과가 다시 와도 화면 낭독기가 되풀이하지 않게 그대로 두고, 바뀐 문구만 바꾼다', async () => {
    const { set } = open({ region, board: boardOf('BPPT'), candidates })
    const live = screen.getByText('로드 판이 읽혀요').closest('[aria-live="polite"]')!
    expect(live).toBeTruthy()
    const changes: MutationRecord[] = []
    const observer = new MutationObserver((records) => changes.push(...records))
    observer.observe(live, { childList: true, characterData: true, attributes: true, subtree: true })
    // 자동 인식은 0.5초마다 내용이 같은 새 값을 준다.
    set({ board: boardOf('BPPT'), candidates: structuredClone(candidates) })
    await Promise.resolve()
    expect(changes).toEqual([])
    set({ board: { ...boardOf('BPPT'), counts: null }, candidates: [], problem: 'unreadable' })
    await Promise.resolve()
    expect(changes.length).toBeGreaterThan(0)
    expect(live.textContent).toContain('집계를 읽지 못했어요')
    observer.disconnect()
  })
})
