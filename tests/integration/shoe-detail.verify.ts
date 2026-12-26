// @vitest-environment jsdom
// P2-S4-V. 실제 데이터 계층(createServices와 IndexedDB)을 화면에 붙여 연결점을 확인한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildAskRoad, buildRoads, buildShoeStats } from '@scoreboard/core'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'
import type { Services } from '../../apps/web/src/state/types.ts'
import { fakeServices, shoeOf } from '../../apps/web/src/testing/fakeServices.ts'

const ID = '00000000-0000-4000-8000-000000000001'
const COPY = '00000000-0000-4000-8000-000000000002'
const disposers: (() => void)[] = []
// jsdom에는 scrollTo가 없다.
window.scrollTo = () => {}
afterEach(() => {
  cleanup()
  for (const dispose of disposers.splice(0)) dispose()
})

async function realServices() {
  const services = await createServices({
    dbName: 'verify-detail',
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
  })
  disposers.push(services.dispose)
  await services.settings.update({ onboardingAcceptedAt: 1 })
  await services.shoes.save(shoeOf('BBPPbBBpPPT', { id: ID, title: '확인용', status: 'closed' }))
  await services.shoes.save(shoeOf('B', { id: COPY, title: '사본', status: 'closed', conflictOf: ID }))
  return services
}

async function open(services: Services, path = `/shoes/${ID}`) {
  window.history.replaceState(null, '', path)
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  await screen.findByRole('table', { name: '판 목록' })
  return userEvent.setup()
}

const needs = (resource: string): string[] => {
  const spec = parse(readFileSync(join(import.meta.dirname, '../../specs/screens/shoe-detail.yaml'), 'utf8')) as {
    data_requirements: { resource: string; needs: string[] }[]
  }
  return spec.data_requirements.find((item) => item.resource === resource)!.needs
}
const has = (value: object, fields: string[]) => {
  for (const field of fields) expect(value).toHaveProperty(field)
}

describe('Field Coverage', () => {
  it('shoes', async () => {
    const services = await realServices()
    const fields = ['id', 'title', 'status', 'startedAt', 'updatedAt', 'conflictOf']
    expect(needs('shoes')).toEqual(fields)
    has((await services.shoes.get(COPY))!, fields)
    await open(services, `/shoes/${COPY}`)
    expect(screen.getByRole('heading', { level: 2, name: '사본' })).toBeTruthy()
    expect(screen.getByText('충돌로 만든 사본')).toBeTruthy()
    expect(screen.getByText(/^시작 /)).toBeTruthy()
  })

  it('rounds', async () => {
    const services = await realServices()
    const fields = ['id', 'winner', 'playerPair', 'bankerPair', 'source', 'recordedAt']
    // 카드는 읽은 판에만 있다.
    expect(needs('rounds')).toEqual([...fields, 'cards'])
    const rounds = (await services.shoes.get(ID))!.rounds
    expect(rounds).toHaveLength(9)
    for (const round of rounds) has(round, fields)
    await open(services)
    const rows = within(screen.getByRole('table', { name: '판 목록' })).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(9)
    expect(rows[3]!.textContent).toContain('플레이어')
    expect(rows[3]!.textContent).toContain('뱅커 페어')
    expect(rows[3]!.textContent).toContain('수동')
    expect(rows[3]!.textContent).toMatch(/\d{2}:\d{2}:\d{2}/)
  })

  it('roads와 ask_road', async () => {
    const services = await realServices()
    const roads = ['beadPlate', 'bigRoad', 'eye', 'small', 'cockroach']
    expect(needs('roads')).toEqual(roads)
    expect(needs('ask_road')).toEqual(['banker', 'player', 'previewCells'])
    const rounds = (await services.shoes.get(ID))!.rounds
    has(buildRoads(rounds), roads)
    has(buildAskRoad(rounds), ['banker', 'player', 'previewCells'])
    await open(services)
    for (const name of ['구슬판', '대로', '대안로', '소로', '갑충로']) {
      expect(screen.getByRole('img', { name: new RegExp(`^${name},`) })).toBeTruthy()
    }
    for (const name of [/^다음이 뱅커면/, /^다음이 플레이어면/]) expect(screen.getByRole('button', { name })).toBeTruthy()
  })

  it('shoe_stats', async () => {
    const services = await realServices()
    const fields = ['roundCount', 'bankerCount', 'playerCount', 'tieCount', 'bankerPairCount', 'playerPairCount']
    expect(needs('shoe_stats')).toEqual(fields)
    has(buildShoeStats((await services.shoes.get(ID))!.rounds), fields)
    await open(services)
    expect(screen.getByText('9판')).toBeTruthy()
    const counts = [...screen.getByLabelText('기록된 횟수').children].map((item) => item.textContent)
    expect(counts).toEqual(['뱅커4', '플레이어4', '타이1', '뱅커 페어1', '플레이어 페어1'])
  })
})

describe('Navigation', () => {
  it('shoe_actions → /', async () => {
    const services = await realServices()
    const user = await open(services)
    await user.click(screen.getByRole('button', { name: '이어서 기록' }))
    expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
    expect(window.location.pathname).toBe('/')
    expect(services.recorder.getSnapshot().shoe?.id).toBe(ID)
  })

  it('shoe_actions → /shoes', async () => {
    const user = await open(await realServices())
    await user.click(screen.getByRole('button', { name: '삭제' }))
    expect(await screen.findByRole('list', { name: '저장된 슈' })).toBeTruthy()
    expect(window.location.pathname).toBe('/shoes')
  })
})

describe('공통 컴포넌트', () => {
  it('main_nav, legal_footer, road_board, ask_road_rows', async () => {
    await open(await realServices())
    expect(screen.getAllByRole('navigation', { name: '주 메뉴' }).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: '개인정보처리방침' })).toBeTruthy()
    expect(document.querySelectorAll('section.road')).toHaveLength(5)
    expect(document.querySelectorAll('.ask-rows .ask-row')).toHaveLength(2)
  })

  it('save_error', async () => {
    await open(fakeServices({ shoes: [shoeOf('B', { id: ID })], device: { saveState: 'failed' } }).services)
    expect(screen.getByRole('alert').textContent).toContain('기록을 저장하지 못했어요')
  })

  it('undo_toast', async () => {
    const user = await open(await realServices())
    await user.click(screen.getByRole('button', { name: '삭제' }))
    expect(await screen.findByRole('button', { name: '되돌리기' })).toBeTruthy()
    expect(screen.getByText('삭제했어요: 확인용')).toBeTruthy()
  })
})
