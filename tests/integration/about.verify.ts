// @vitest-environment jsdom
// P2-S7-V 안내와 약관 연결점 검증. 실제 데이터 계층(createServices)과 앱 전체를 연결해 확인한다.
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'

const yaml = <T>(path: string) => parse(readFileSync(`${process.cwd()}/${path}`, 'utf8')) as T

const TABS = [
  ['/about', '안내', '읽는 법'],
  ['/terms', '이용약관', '이용약관'],
  ['/privacy', '개인정보처리방침', '개인정보처리방침'],
] as const

const opened: { dispose(): void }[] = []

async function show(path: string) {
  window.history.replaceState(null, '', path)
  const services = await createServices({
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
  })
  opened.push(services)
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  // 안내 화면은 열 때 불러온다.
  if (path !== '/') await screen.findByRole('heading', { level: 1, name: '안내와 약관' }, { timeout: 5000 })
  return services
}

const tabs = () => within(screen.getByRole('navigation', { name: '문서' }))

afterEach(() => {
  cleanup()
  for (const item of opened.splice(0)) item.dispose()
  window.history.replaceState(null, '', '/')
})

describe('Field Coverage', () => {
  it('settings.locale: 리소스 정의와 실제 값에 있고 화면 언어를 정한다', async () => {
    const spec = yaml<{ data_requirements: { resource: string; needs: string[] }[] }>('specs/screens/about.yaml')
    expect(spec.data_requirements).toContainEqual({ resource: 'settings', needs: ['locale'] })
    expect(yaml<{ resources: { settings: { fields: object } } }>('specs/domain/resources.yaml').resources.settings.fields).toHaveProperty('locale')

    const services = await show('/about')
    expect(services.settings.getSnapshot()).toHaveProperty('locale', 'ko')
    await services.settings.update({ locale: 'en' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Guide and policies' })).toBeTruthy()
  })
})

describe('Navigation', () => {
  it.each(TABS)('doc_tabs: %s로 이동한다', async (path, label, heading) => {
    await show(path === '/about' ? '/terms' : '/about')
    fireEvent.click(tabs().getByRole('link', { name: label }))
    expect(window.location.pathname).toBe(path)
    expect(screen.getByRole('heading', { level: 2, name: heading })).toBeTruthy()
    expect(tabs().getByRole('link', { name: label }).getAttribute('aria-current')).toBe('page')
  })

  it.each(TABS)('back_button: %s에 바로 접속했으면 /로 간다', async (path) => {
    await show(path)
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(screen.getByRole('heading', { level: 1, name: '기록판' })).toBeTruthy()
  })

  it('back_button: 기록판에서 들어와 탭을 바꿔도 /로 돌아간다', async () => {
    const services = await show('/')
    await services.settings.update({ onboardingAcceptedAt: 1 })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(within(screen.getByRole('contentinfo')).getByRole('link', { name: '이용약관' }))
    await screen.findByRole('heading', { level: 1, name: '안내와 약관' }, { timeout: 5000 })
    fireEvent.click(tabs().getByRole('link', { name: '개인정보처리방침' }))
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})

describe('공통 컴포넌트', () => {
  it.each(TABS)('%s: main_nav와 legal_footer를 표시한다', async (path) => {
    await show(path)
    const navs = screen.getAllByRole('navigation', { name: '주 메뉴' })
    for (const nav of navs) expect(within(nav).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/', '/shoes', '/settings'])
    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('다음 결과를 예측하지 않습니다')
    expect(within(footer).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/about', '/terms', '/privacy'])
  })
})
