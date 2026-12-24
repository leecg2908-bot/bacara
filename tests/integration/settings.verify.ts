// @vitest-environment jsdom
// P2-S5-V, P3-S5-T1. 실제 데이터 계층(createServices와 IndexedDB)을 화면에 붙여 연결점을 확인한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { features } from '../../apps/web/src/features.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'
import { shoeOf } from '../../apps/web/src/testing/fakeServices.ts'

const ID = '00000000-0000-4000-8000-000000000001'
/** jsdom에는 화면 공유가 없다. 있는 것처럼 보이게만 하고 부르지는 않는다. */
const env = { navigator: { onLine: true, userAgent: 'x', mediaDevices: { getDisplayMedia: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} }
const disposers: (() => void)[] = []
// jsdom에는 scrollTo가 없다.
window.scrollTo = () => {}
beforeEach(() => Object.defineProperty(navigator, 'vibrate', { value: () => true, configurable: true }))
beforeEach(() => void Object.assign(features, { capture: true }))
afterEach(() => {
  cleanup()
  for (const dispose of disposers.splice(0)) dispose()
})

async function realServices() {
  const services = await createServices({
    dbName: 'verify-settings',
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    env,
  })
  disposers.push(services.dispose)
  await services.settings.update({ onboardingAcceptedAt: 1 })
  await services.shoes.save(shoeOf('BPT', { id: ID, status: 'closed' }))
  return services
}

async function open() {
  const services = await realServices()
  window.history.replaceState(null, '', '/settings')
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  await screen.findByRole('heading', { level: 1, name: '설정' })
  return { services, user: userEvent.setup() }
}

const needs = (resource: string): string[] => {
  const spec = parse(readFileSync(join(import.meta.dirname, '../../specs/screens/settings.yaml'), 'utf8')) as {
    data_requirements: { resource: string; needs: string[] }[]
  }
  return spec.data_requirements.find((item) => item.resource === resource)!.needs
}

describe('Field Coverage', () => {
  it('settings', async () => {
    const fields = ['locale', 'markStyle', 'haptics', 'leftHanded', 'shortcutsEnabled', 'holdSound']
    expect(needs('settings')).toEqual(fields)
    const { services } = await open()
    for (const field of fields) expect(services.settings.getSnapshot()).toHaveProperty(field)
    expect(screen.getByRole('radio', { name: '한국어' })).toHaveProperty('checked', true)
    expect(screen.getByRole('radio', { name: 'B / P / T' })).toHaveProperty('checked', true)
    for (const name of ['진동', '왼손 배치', '키보드 단축키', '확인 요청 소리']) expect(screen.getByRole('switch', { name })).toBeTruthy()
  })

  it('calibrations와 screen_profiles', async () => {
    const { services, user } = await open()
    const profile = services.profiles.getSnapshot()[0]!
    await act(() => services.calibrations.save({ profileId: profile.id, region: { x: 0.1, y: 0.6, width: 0.5, height: 0.2 }, sourceSize: { width: 1600, height: 900 } }))
    for (const field of needs('calibrations')) expect(services.calibrations.getSnapshot()[0]).toHaveProperty(field)
    for (const field of needs('screen_profiles')) expect(profile).toHaveProperty(field)
    expect(screen.getByRole('list', { name: '저장된 화면 영역' }).textContent).toContain(`${profile.name}1600×900 화면`)
    await user.click(screen.getByRole('button', { name: `${profile.name} 1600×900 영역 삭제` }))
    await waitFor(() => expect(services.calibrations.getSnapshot()).toEqual([]))
  })

  it('shoes.id', async () => {
    expect(needs('shoes')).toEqual(['id'])
    const { services, user } = await open()
    expect((await services.shoes.list()).map((shoe) => shoe.id)).toEqual([ID])
    const clear = screen.getByRole('button', { name: '기기 기록 삭제' })
    await waitFor(() => expect(clear).toHaveProperty('disabled', false))
    await user.click(clear)
    expect(screen.getByRole('dialog').textContent).toContain('이 기기의 슈 1개를 삭제해요.')
  })

  it('device_status.platform', async () => {
    expect(needs('device_status')).toEqual(['platform'])
    const { services } = await open()
    expect(['desktop-web', 'mobile-web', 'android']).toContain(services.device.getSnapshot().platform)
  })
})

describe('Navigation', () => {
  it('main_nav → /', async () => {
    const { user } = await open()
    await user.click(within(screen.getAllByRole('navigation', { name: '주 메뉴' })[0]!).getByRole('link', { name: '기록판' }))
    expect(window.location.pathname).toBe('/')
    expect(await screen.findByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
  })

  it('link_list → /account', async () => {
    const { user } = await open()
    await user.click(within(screen.getByRole('navigation', { name: '안내와 계정' })).getByRole('link', { name: '계정' }))
    expect(window.location.pathname).toBe('/account')
    expect(await screen.findByRole('heading', { level: 1, name: '계정' })).toBeTruthy()
  })

  it.each([
    ['안내', '/about'],
    ['이용약관', '/terms'],
    ['개인정보처리방침', '/privacy'],
  ])('link_list %s → %s', async (name, path) => {
    const { user } = await open()
    await user.click(within(screen.getByRole('navigation', { name: '안내와 계정' })).getByRole('link', { name }))
    expect(window.location.pathname).toBe(path)
    expect(await screen.findByRole('heading', { level: 1, name: '안내와 약관' })).toBeTruthy()
  })
})

describe('공통 컴포넌트', () => {
  it('main_nav와 legal_footer', async () => {
    await open()
    expect(screen.getAllByRole('navigation', { name: '주 메뉴' }).length).toBeGreaterThan(0)
    const footer = within(screen.getByRole('contentinfo'))
    for (const name of ['읽는 법', '이용약관', '개인정보처리방침']) expect(footer.getByRole('link', { name })).toBeTruthy()
  })
})
