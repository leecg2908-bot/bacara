// @vitest-environment jsdom
// 가짜 화면을 읽은 진짜 자동 인식과 기록으로 기록판 전체를 확인한다.
import { toCode } from '@scoreboard/vision/testing'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CaptureAlerts } from '../../app/CaptureAlerts.tsx'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { PROFILE_ID, boardOf, createFakeScreen } from '../../capture/testing/fakeScreen.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { createServices } from '../../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from '../../state/testing/fakes.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(cleanup)

/** 화면의 판을 옮기고 자동 기록을 시작한 기록판을 연다. */
async function track(code: string) {
  const shared = createFakeScreen()
  let time = 1_000_000
  const services = await createServices({
    dbName: 't',
    indexedDB: new IDBFactory(),
    now: () => time,
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: createManualTimer().schedule,
    fetch: async (path) => (String(path).startsWith('/config/') ? new Response('{"disabled":[]}') : new Response('{}', { status: 503 })),
    env: { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} },
    openScreen: shared.open,
  })
  await services.settings.update({ onboardingAcceptedAt: 1 })
  const { capture, recorder } = services
  /** 같은 화면을 seconds초 동안 0.5초마다 읽는다. */
  const read = (shown: string, seconds = 1.5) => {
    for (let count = 0; count < seconds * 2; count += 1) {
      time += 500
      shared.frame(boardOf(shown))
    }
  }
  await capture.selectScreen(PROFILE_ID)
  read(code, 0.5)
  await until(() => capture.getSnapshot().region !== undefined)
  read(code, 0.5)
  capture.confirmRegion()
  read(code)
  expect(await capture.confirmBoard(capture.getSnapshot().candidates[0] ?? [], 'continue')).toBeNull()

  render(
    <StrictMode>
      <ServicesContext value={services}>
        <ToastProvider>
          <CaptureAlerts />
          <ScoreboardScreen />
        </ToastProvider>
      </ServicesContext>
    </StrictMode>,
  )
  const user = userEvent.setup()
  return {
    services,
    user,
    show: (shown: string, seconds?: number) => act(() => read(shown, seconds)),
    record: () => toCode((recorder.getSnapshot().shoe?.rounds ?? []).map((round) => round.winner)),
    review: () => user.click(screen.getByRole('button', { name: '확인하기' })),
    choose: (name: string) => user.click(within(screen.getByRole('dialog')).getByRole('button', { name })),
  }
}
const status = () => within(screen.getByRole('region', { name: '자동 인식' })).getByRole('status').textContent
const undoToast = (message: string) => within(screen.getByText(message).parentElement!).getByRole('button', { name: '되돌리기' })
const input = (name: string) => within(screen.getByRole('group', { name: '결과 입력' })).getByRole('button', { name })

it('3번째 판이 화면과 다르면 멈추고, 화면대로 고치면 이어 가며, 되돌릴 수 있다', async () => {
  const { show, record, review, choose, user } = await track('BPPBPB')
  expect(status()).toBe('자동 기록 중')
  show('BPBBPB', 7)
  expect(status()).toContain('확인이 필요해요')
  await review()
  expect(within(screen.getByRole('dialog')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['3판: 화면 뱅커, 내 기록 플레이어'])
  await choose('화면대로 고치기')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(record()).toBe('BPBBPB')
  expect(status()).toBe('자동 기록 중')

  await user.click(undoToast('화면대로 고쳤어요'))
  expect(record()).toBe('BPPBPB')
  // 되돌린 뒤에도 화면과 다르면 다시 묻는다.
  show('BPBBPB', 7)
  expect(status()).toContain('확인이 필요해요')
})

it('고친 뒤에 새 판이 자동으로 더해졌어도 되돌리기는 고치기 전으로 돌아간다', async () => {
  const { show, record, review, choose, user } = await track('BPPBPB')
  show('BPBBPB', 7)
  await review()
  await choose('화면대로 고치기')
  show('BPBBPBP')
  expect(record()).toBe('BPBBPBP')
  await user.click(undoToast('화면대로 고쳤어요'))
  expect(record()).toBe('BPPBPB')
})

it('내 기록을 유지하면 기록을 바꾸지 않고, 계속 다르면 다시 묻는다', async () => {
  const { show, record, review, choose } = await track('BPPBPB')
  show('BPBBPB', 7)
  await review()
  await choose('내 기록 유지')
  expect(record()).toBe('BPPBPB')
  expect(status()).toBe('자동 기록 중')
  show('BPBBPB', 8)
  expect(status()).toContain('확인이 필요해요')
  await review()
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: '위치 다시 맞추기' })).toBeTruthy()
  await choose('화면대로 고치기')
  expect(record()).toBe('BPBBPB')
})

it('직접 고쳐서 화면과 같아지면 이어 가고, 되돌리기로 취소할 수 있다', async () => {
  const { show, record, review, choose, user } = await track('BPPBPB')
  show('BPBBPB', 7)
  await review()
  await choose('직접 고치기')
  const editor = within(screen.getByRole('dialog', { name: '3판 고치기' }))
  await user.click(editor.getByRole('radio', { name: '뱅커' }))
  await user.click(editor.getByRole('button', { name: '저장' }))
  expect(record()).toBe('BPBBPB')
  show('BPBBPB')
  expect(status()).toBe('자동 기록 중')
  await user.click(input('되돌리기'))
  expect(record()).toBe('BPPBPB')
})

it('새 슈를 시작하면 화면의 판을 옮기고, 알림의 되돌리기로 이전 슈로 돌아간다', async () => {
  const { show, record, review, choose, user, services } = await track('BPPBPB')
  show('PP', 8)
  await review()
  await choose('새 슈 시작')
  await waitFor(() => expect(record()).toBe('PP'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(status()).toBe('자동 기록 중')
  expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
  await user.click(undoToast('새 슈를 시작했어요'))
  await waitFor(() => expect(record()).toBe('BPPBPB'))
  expect((await services.shoes.list()).filter((shoe) => shoe.status === 'active')).toHaveLength(1)
})

it('순서가 여럿이면 고른 순서로 이어 간다', async () => {
  const { show, record, review, choose, user } = await track('BPT')
  show('BPTTPT')
  expect(status()).toContain('화면에 맞는 순서가 여러 개')
  await review()
  const panel = within(screen.getByRole('dialog'))
  const options = panel.getAllByRole<HTMLInputElement>('radio')
  expect(options).toHaveLength(2)
  const names = options.map((option) => option.closest('label')?.querySelector('[role=img]')?.getAttribute('aria-label'))
  await user.click(options[names.findIndex((name) => name?.includes('4판 플레이어'))]!)
  await choose('화면대로 고치기')
  expect(record()).toBe('BPTPTT')
  show('BPTPTTB')
  expect(record()).toBe('BPTPTTB')
})

it('화면이 비면 새 슈를 시작했다고 알리고 되돌릴 수 있다', async () => {
  const { show, record, user } = await track('BPPBPB')
  show('', 8)
  await waitFor(() => expect(screen.getByText('새 슈를 시작했어요')).toBeTruthy())
  expect(record()).toBe('')
  await user.click(undoToast('새 슈를 시작했어요'))
  await waitFor(() => expect(record()).toBe('BPPBPB'))
})

it('확인 창을 연 채 새 슈가 시작되면 새 슈 알림과 되돌리기가 남는다', async () => {
  const { show, record, review } = await track('BPPBPB')
  show('BPBBPB', 7)
  await review()
  show('', 8)
  await waitFor(() => expect(record()).toBe(''))
  await waitFor(() => expect(undoToast('새 슈를 시작했어요. 앞 슈에 빠진 판이 있을 수 있어요')).toBeTruthy())
  expect(screen.queryByText('화면과 기록이 다시 같아져서 자동 기록을 이어 가요')).toBeNull()
})

it('자동 기록 중에도 직접 입력할 수 있고, 같은 판을 두 번 기록하지 않는다', async () => {
  const { show, record, user } = await track('BPPBPB')
  await user.click(input('뱅커 페어'))
  await user.click(input('뱅커'))
  expect(record()).toBe('BPPBPBB')
  show('BPPBPB', 8)
  expect(status()).toBe('자동 기록 중')
  show('BPPBPBB')
  expect(record()).toBe('BPPBPBB')
  show('BPPBPBBP')
  expect(record()).toBe('BPPBPBBP')
  await user.click(input('되돌리기'))
  expect(record()).toBe('BPPBPBB')
})

it('확인을 기다리는 동안에도 직접 입력할 수 있다', async () => {
  const { show, record, user } = await track('BPPBPB')
  show('BPBBPB', 7)
  await user.click(input('플레이어'))
  expect(record()).toBe('BPPBPBP')
  expect(status()).toContain('확인이 필요해요')
})
