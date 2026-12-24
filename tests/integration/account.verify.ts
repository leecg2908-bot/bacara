// @vitest-environment jsdom
// P5-S6-V. 화면, 데이터 계층, API 처리기, 로컬 D1을 모두 진짜로 이어 연결점을 확인한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks, until } from '../../apps/web/src/state/testing/fakes.ts'
import { createDevice, openMailbox, request } from '../functions/api/v1/_lib/connect.ts'
import { migrate, openDatabase, reset, rows, SECRET } from '../functions/api/v1/_lib/helpers.ts'
import { signIn } from '../functions/api/v1/_lib/signIn.ts'

const EMAIL = 'me@example.com'
let database: Awaited<ReturnType<typeof openDatabase>>
let mailbox: Awaited<ReturnType<typeof openMailbox>>
const disposers: (() => void)[] = []
// jsdom에는 scrollTo가 없다.
window.scrollTo = () => {}
beforeAll(async () => {
  database = await openDatabase()
  mailbox = await openMailbox()
  await migrate(database.db)
})
beforeEach(() => reset(database.db))
afterEach(() => {
  cleanup()
  // 시험마다 새 기기다.
  localStorage.clear()
  for (const dispose of disposers.splice(0)) dispose()
})
afterAll(async () => {
  mailbox.close()
  await database.close()
})

async function open() {
  const device = createDevice(database.db, mailbox.url)
  const services = await createServices({ dbName: 'verify-account', indexedDB: new IDBFactory(), detectLocale: () => 'ko', locks: createFakeLocks(), createChannel: createFakeChannels(), fetch: device.fetch })
  disposers.push(services.dispose)
  await services.settings.update({ onboardingAcceptedAt: 1 })
  expect(services.recorder.record({ winner: 'banker', playerPair: false, bankerPair: false })).toBeNull()
  await until(() => services.device.getSnapshot().saveState === 'saved')
  window.history.replaceState(null, '', '/account')
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  await screen.findByRole('heading', { level: 1, name: '계정' })
  return { ...device, services, user: userEvent.setup() }
}
const press = (name: string) => screen.findByRole('button', { name })

async function openSignedIn() {
  const shown = await open()
  await shown.user.type(screen.getByRole('textbox', { name: '이메일' }), EMAIL)
  await shown.user.click(await press('코드 받기'))
  await shown.user.type(await screen.findByRole('textbox', { name: '6자리 코드' }), mailbox.codes.get(EMAIL)!)
  await shown.user.click(await press('로그인'))
  await screen.findByRole('heading', { name: '내 계정' })
  await waitFor(() => expect(shown.services.sync.getSnapshot()).toMatchObject({ state: 'idle', pendingCount: 0, lastSyncedAt: expect.any(Number) as number }))
  return shown
}

const needs = (resource: string): string[] => {
  const spec = parse(readFileSync(join(import.meta.dirname, '../../specs/screens/account.yaml'), 'utf8')) as { data_requirements: { resource: string; needs: string[] }[] }
  return spec.data_requirements.find((item) => item.resource === resource)!.needs
}

describe('Field Coverage', () => {
  it('login: 이메일과 코드를 보내고 만료 시각과 남은 횟수를 보여 준다', async () => {
    expect(needs('login')).toEqual(['email', 'code', 'attemptsRemaining', 'expiresAt'])
    const { user } = await open()
    await user.type(screen.getByRole('textbox', { name: '이메일' }), EMAIL)
    await user.click(await press('코드 받기'))
    expect(await screen.findByText(/^\d{2}:\d{2}까지 쓸 수 있어요\.$/)).toBeTruthy()
    await user.type(screen.getByRole('textbox', { name: '6자리 코드' }), mailbox.codes.get(EMAIL) === '000000' ? '111111' : '000000')
    await user.click(await press('로그인'))
    expect((await screen.findByRole('alert')).textContent).toContain('4번 더')
  })

  it('account와 sync_status: 이메일, 상태, 마지막 시각, 올리지 않은 수', async () => {
    expect(needs('account')).toEqual(['email', 'plan'])
    expect(needs('sync_status')).toEqual(['state', 'lastSyncedAt', 'pendingCount'])
    const { services, fetch } = await openSignedIn()
    expect(screen.getByText(EMAIL)).toBeTruthy()
    expect(screen.getByText(/마지막 동기화/)).toBeTruthy()
    expect(await (await fetch('/api/v1/me')).json()).toEqual({ id: expect.any(String) as string, email: EMAIL, locale: 'ko', plan: 'free' })
    expect(services.recorder.record({ winner: 'player', playerPair: false, bankerPair: false })).toBeNull()
    expect(await screen.findByText('올리지 않은 변경 1개')).toBeTruthy()
  })
})

describe('Auth와 Endpoint', () => {
  it('로그인하기 전에는 아무 요청도 하지 않고, 로그인한 뒤에만 계정을 묻는다', async () => {
    const { log, user } = await open()
    await new Promise((done) => setTimeout(done, 50))
    expect(log).toEqual([])
    await user.type(screen.getByRole('textbox', { name: '이메일' }), EMAIL)
    await user.click(await press('코드 받기'))
    await screen.findByRole('textbox', { name: '6자리 코드' })
    expect(log).toEqual(['POST /auth/code 200'])
    await user.type(screen.getByRole('textbox', { name: '6자리 코드' }), mailbox.codes.get(EMAIL)!)
    await user.click(await press('로그인'))
    await waitFor(() => expect(log).toContain('GET /me 200'))
    expect(log.indexOf('POST /auth/verify 200')).toBeLessThan(log.indexOf('GET /me 200'))
    expect(log.filter((line) => line.endsWith('401'))).toEqual([])
  })

  it('로그아웃과 계정 삭제가 서버까지 간다', async () => {
    const first = await openSignedIn()
    expect(await rows(database.db, 'SELECT round_count FROM shoes')).toEqual([{ round_count: 1 }])
    await first.user.click(await press('로그아웃'))
    await screen.findByRole('textbox', { name: '이메일' })
    expect(first.log.at(-1)).toBe('POST /auth/logout 204')
    expect(await rows(database.db, 'SELECT * FROM sessions')).toEqual([])
    cleanup()

    const second = await openSignedIn()
    await second.user.click(await press('계정 삭제'))
    const dialog = within(screen.getByRole('dialog', { hidden: true }))
    await second.user.click(dialog.getByRole('button', { name: '계정 삭제', hidden: true }))
    await screen.findByRole('textbox', { name: '이메일' })
    expect(second.log).toContain('DELETE /me 204')
    for (const table of ['users', 'sessions', 'shoes', 'entitlements']) expect(await rows(database.db, `SELECT * FROM ${table}`), table).toEqual([])
    // 이 기기에서 기록한 슈와, 첫 기기가 올려 둔 슈가 그대로 남는다.
    expect(await second.services.shoes.list()).toHaveLength(2)
  })

  it.each([['POST', '/auth/logout', {}], ['GET', '/me', undefined], ['DELETE', '/me', undefined]] as const)('%s %s: 로그인하지 않으면 401, 하면 정상', async (method, path, body) => {
    const env = { DB: database.db, AUTH_SECRET: SECRET }
    expect((await request(env, method, path, { body })).status).toBe(401)
    const { cookie } = await signIn(database.db, EMAIL)
    expect((await request(env, method, path, { body, cookie })).ok).toBe(true)
  })
})

describe('Navigation과 공통 컴포넌트', () => {
  it('account_info → /shoes, main_nav → /settings', async () => {
    const { user } = await openSignedIn()
    await user.click(screen.getByRole('link', { name: '슈 기록 보기' }))
    expect(window.location.pathname).toBe('/shoes')
    await screen.findByRole('heading', { level: 1, name: '슈 기록' })
    await user.click(within(screen.getAllByRole('navigation', { name: '주 메뉴' })[0]!).getByRole('link', { name: '설정' }))
    expect(window.location.pathname).toBe('/settings')
    expect(await screen.findByRole('heading', { level: 1, name: '설정' })).toBeTruthy()
  })

  it('main_nav와 legal_footer', async () => {
    await open()
    expect(screen.getAllByRole('navigation', { name: '주 메뉴' }).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: '개인정보처리방침' })).toBeTruthy()
  })
})
