// 타이의 자리가 너무 많아 물어봐야 할 때, 세션이 물을 것을 화면에 넘기고 정한 순서로 기록을 시작하는지 본다.
import { completeTies } from '@scoreboard/vision'
import { toCode, winnersOf } from '@scoreboard/vision/testing'
import { IDBFactory } from 'fake-indexeddb'
import { expect, it } from 'vitest'
import { createServices } from '../state/createServices.ts'
import { createFakeChannels, createFakeLocks, createIds, createManualTimer, until } from '../state/testing/fakes.ts'
import { PROFILE_ID, boardOf, createFakeScreen } from './testing/fakeScreen.ts'

const TIES = 'BTTTPTTTBTPTB'

async function share(code: string) {
  const screen = createFakeScreen()
  const clock = { t: 1_000_000 }
  const { capture, recorder } = await createServices({
    dbName: 't',
    indexedDB: new IDBFactory(),
    now: () => clock.t,
    newId: createIds(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    schedule: createManualTimer().schedule,
    fetch: async () => new Response('{"disabled":[]}'),
    env: { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} },
    openScreen: screen.open,
  })
  const show = (shown: string, frames = 3) => {
    for (let count = 0; count < frames; count += 1) {
      clock.t += 500
      screen.frame(boardOf(shown))
    }
  }
  await capture.selectScreen(PROFILE_ID)
  show(code, 1)
  await until(() => capture.getSnapshot().region !== undefined)
  show(code)
  return { capture, show, record: () => toCode((recorder.getSnapshot().shoe?.rounds ?? []).map((round) => round.winner)) }
}

it('자리마다 정한 순서로 자동 기록을 시작하고 다음 판부터 스스로 잇는다', async () => {
  const { capture, show, record } = await share(TIES)
  capture.confirmRegion()
  show(TIES)
  const { problem, tiePlan } = capture.getSnapshot()
  expect(problem).toBe('too-many-ties')
  const winners = completeTies(tiePlan!, [0, 3, 3, 1, 1])!
  expect(await capture.confirmBoard(winners, 'continue')).toBeNull()
  expect(record()).toBe(TIES)
  expect(capture.getSnapshot()).toMatchObject({ state: 'tracking' })
  show(`${TIES}B`)
  expect(record()).toBe(`${TIES}B`)
})

it('순서를 정할 수 있게 되면 묻지 않는다', async () => {
  const { capture, show } = await share(TIES)
  expect(capture.getSnapshot().tiePlan).toBeDefined()
  show('BPPB')
  expect(capture.getSnapshot()).toMatchObject({ candidates: [winnersOf('BPPB')] })
  expect(capture.getSnapshot().tiePlan).toBeUndefined()
})
