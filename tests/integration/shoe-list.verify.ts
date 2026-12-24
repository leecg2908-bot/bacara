// @vitest-environment jsdom
// P2-S3-V, P5-S3-V. 실제 데이터 계층(createServices와 IndexedDB)을 화면에 붙여 연결점을 확인한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildRoads, buildShoeStats, decodeSyncShoe, toSyncShoe } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'
import { fakeServices, shoeOf } from '../../apps/web/src/testing/fakeServices.ts'
import type { Services } from '../../apps/web/src/state/types.ts'
import { request } from '../functions/api/v1/_lib/connect.ts'
import { migrate, openDatabase, SECRET } from '../functions/api/v1/_lib/helpers.ts'
import { signIn } from '../functions/api/v1/_lib/signIn.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const disposers: (() => void)[] = []
// jsdom에는 scrollTo가 없다.
window.scrollTo = () => {}
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const dispose of disposers.splice(0)) dispose()
})

async function realServices() {
  const services = await createServices({
    dbName: 'verify-list',
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
  })
  disposers.push(services.dispose)
  await services.settings.update({ onboardingAcceptedAt: 1 })
  await services.shoes.save(shoeOf('BPPTbp', { id: id(1), title: '첫째', status: 'closed', startedAt: 1_000_000 }))
  await services.shoes.save(shoeOf('BB', { id: id(2), title: '사본', status: 'closed', startedAt: 2_000_000, conflictOf: id(1) }))
  return services
}

function open(services: Services, path = '/shoes') {
  window.history.replaceState(null, '', path)
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  return userEvent.setup()
}
const rows = async () => within(await screen.findByRole('list', { name: '저장된 슈' })).getAllByRole('listitem')

const needs = (resource: string): string[] => {
  const spec = parse(readFileSync(join(import.meta.dirname, '../../specs/screens/shoe-list.yaml'), 'utf8')) as {
    data_requirements: { resource: string; needs: string[] }[]
  }
  return spec.data_requirements.find((item) => item.resource === resource)!.needs
}

describe('Field Coverage', () => {
  it('shoes: 명세가 요구하는 필드를 저장소가 돌려주고 화면이 쓴다', async () => {
    const services = await realServices()
    const fields = ['id', 'title', 'status', 'startedAt', 'updatedAt', 'deletedAt', 'conflictOf']
    expect(needs('shoes')).toEqual(fields)
    await services.shoes.hide(id(1))
    const hidden = (await services.shoes.get(id(1)))!
    await services.shoes.restore(hidden)
    const copy = (await services.shoes.get(id(2)))!
    for (const field of fields.filter((name) => name !== 'deletedAt')) expect(copy).toHaveProperty(field)
    // deletedAt은 숨긴 슈에만 있다.
    expect(hidden.deletedAt).toEqual(expect.any(Number))
    expect((await services.shoes.get(id(1)))!).not.toHaveProperty('deletedAt')

    open(services)
    const [first, second] = await rows()
    expect(within(first!).getByRole('link', { name: '사본' }).getAttribute('href')).toBe(`/shoes/${id(2)}`)
    expect(first!.textContent).toContain('충돌로 만든 사본')
    expect(second!.textContent).not.toContain('충돌로 만든 사본')
  })

  it('shoe_stats와 roads.bigRoad: 값이 있고 줄에 표시된다', async () => {
    const services = await realServices()
    expect(needs('shoe_stats')).toEqual(['roundCount', 'bankerCount', 'playerCount', 'tieCount'])
    expect(needs('roads')).toEqual(['bigRoad'])
    const shoe: Shoe = (await services.shoes.get(id(1)))!
    expect(buildShoeStats(shoe.rounds)).toMatchObject({ roundCount: 4, bankerCount: 1, playerCount: 2, tieCount: 1 })
    expect(buildRoads(shoe.rounds).bigRoad).toHaveLength(2 + 1)

    open(services)
    const row = (await rows())[1]!
    expect(row.textContent).toContain('4판')
    expect(row.textContent).toContain('뱅커 1')
    expect(row.textContent).toContain('플레이어 2')
    expect(row.textContent).toContain('타이 1')
    // B, P, P: 타이는 칸을 따로 만들지 않는다.
    expect(row.querySelectorAll('svg [data-mark]')).toHaveLength(3)
  })
})

describe('Navigation', () => {
  it('shoe_row → /shoes/:shoeId', async () => {
    const user = open(await realServices())
    await user.click(within((await rows())[1]!).getByRole('link', { name: '첫째' }))
    expect(window.location.pathname).toBe(`/shoes/${id(1)}`)
    expect(await screen.findByRole('heading', { level: 2, name: '첫째' })).toBeTruthy()
  })

  it('shoe_list → /', async () => {
    const services = await realServices()
    await services.clearDevice()
    const user = open(services)
    await user.click(await screen.findByRole('link', { name: '기록 시작' }))
    expect(window.location.pathname).toBe('/')
    expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
  })
})

describe('공통 컴포넌트', () => {
  it('main_nav와 legal_footer를 보여 준다', async () => {
    open(await realServices())
    await rows()
    expect(screen.getAllByRole('navigation', { name: '주 메뉴' }).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: '이용약관' })).toBeTruthy()
  })

  it('save_error: 저장에 실패하면 알린다', async () => {
    open(fakeServices({ shoes: [shoeOf('B')], device: { saveState: 'failed' } }).services)
    await rows()
    expect(screen.getByRole('alert').textContent).toContain('기록을 저장하지 못했어요')
  })

  it('undo_toast: 삭제하면 되돌리기 알림이 뜨고 되돌리면 저장소에 남는다', async () => {
    const services = await realServices()
    const user = open(services)
    await rows()
    await user.click(screen.getByRole('button', { name: '첫째 삭제' }))
    await user.click(await screen.findByRole('button', { name: '되돌리기' }))
    await waitFor(async () => expect((await services.shoes.list()).map((shoe) => shoe.id)).toEqual([id(2), id(1)]))
  })
})

describe('동기화 (P5)', () => {
  const account = { status: 'signed-in', email: 'me@example.com' } as const

  it('sync_status: 상태와 마지막 시각을 보여 준다', async () => {
    expect(needs('sync_status')).toEqual(['state', 'lastSyncedAt', 'pendingCount'])
    open(fakeServices({ account, sync: { state: 'idle', pendingCount: 0, lastSyncedAt: new Date(2026, 11, 23, 14, 5).getTime() } }).services)
    expect(await screen.findByText(/마지막 동기화.*14:05/)).toBeTruthy()
  })

  it('sync_bar → /account', async () => {
    const user = open(await realServices())
    await user.click(await screen.findByRole('link', { name: '동기화 켜기' }))
    expect(window.location.pathname).toBe('/account')
    expect(await screen.findByRole('heading', { level: 1, name: '계정' })).toBeTruthy()
  })

  describe('Endpoint', () => {
    let database: Awaited<ReturnType<typeof openDatabase>>
    beforeAll(async () => {
      database = await openDatabase()
      await migrate(database.db)
    })
    afterAll(() => database.close())

    it('GET, PUT, DELETE: 로그인하지 않으면 401, 하면 정상', async () => {
      const env = { DB: database.db, AUTH_SECRET: SECRET }
      const body = toSyncShoe(shoeOf('BPT', { id: id(9) }))
      const { cookie } = await signIn(database.db, 'me@example.com')
      const calls = [['PUT', `/shoes/${id(9)}`, { body }], ['GET', '/shoes', {}], ['DELETE', `/shoes/${id(9)}?revision=1`, {}]] as const
      for (const [method, path, options] of calls) {
        expect((await request(env, method, path, options)).status, `${method} ${path}`).toBe(401)
        const response = await request(env, method, path, { ...options, cookie })
        expect(response.ok, `${method} ${path}`).toBe(true)
        // 서버가 준 슈를 앱의 검증기가 그대로 읽는다.
        if (method === 'GET') expect(decodeSyncShoe(((await response.json()) as { shoes: unknown[] }).shoes[0])).toMatchObject({ ok: true, value: { id: id(9), revision: 1 } })
      }
    })
  })
})
