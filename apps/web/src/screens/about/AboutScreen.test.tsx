// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildRoads } from '@scoreboard/core'
import type { Locale } from '@scoreboard/core'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { AboutScreen } from './AboutScreen.tsx'
import type { AboutDocument } from './AboutScreen.tsx'
import { HelpLine } from './HelpLine.tsx'
import { LEGAL } from './legal/index.ts'
import { GUIDE_EXAMPLES, roundsOfGuide } from './guideExamples.ts'

beforeEach(() => window.history.replaceState(null, '', '/about'))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function show(document: AboutDocument = 'guide', locale: Locale = 'ko') {
  render(
    <ServicesContext value={fakeServices({ settings: { locale } }).services}>
      <AboutScreen document={document} />
    </ServicesContext>,
  )
  return userEvent.setup()
}
const license = (name: string) => readFileSync(join(import.meta.dirname, '../../../../../LICENSES', `${name}.txt`), 'utf8')
const main = () => screen.getByRole('main')

describe('탭과 뒤로', () => {
  it.each([
    ['guide', '/about'],
    ['terms', '/terms'],
    ['privacy', '/privacy'],
  ] as const)('%s 탭을 현재 화면으로 표시한다', (document, path) => {
    show(document)
    const tabs = within(screen.getByRole('navigation', { name: '문서' })).getAllByRole('link')
    expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual(['/about', '/terms', '/privacy'])
    expect(tabs.filter((tab) => tab.getAttribute('aria-current') === 'page').map((tab) => tab.getAttribute('href'))).toEqual([path])
  })

  it('탭 이동은 기록을 쌓지 않아 뒤로가 이전 화면으로 간다', async () => {
    const push = vi.spyOn(window.history, 'pushState')
    const user = show()
    await user.click(within(screen.getByRole('navigation', { name: '문서' })).getByRole('link', { name: '이용약관' }))
    expect(window.location.pathname).toBe('/terms')
    expect(push).not.toHaveBeenCalled()
  })

  it('바로 접속한 화면에서 뒤로 버튼은 기록판으로 간다', async () => {
    window.history.replaceState(null, '', '/privacy')
    const user = show('privacy')
    await user.click(screen.getByRole('button', { name: '뒤로' }))
    expect(window.location.pathname).toBe('/')
  })
})

describe('읽는 법', () => {
  it('로드 5개와 問路를 설명한다', () => {
    show()
    for (const name of ['구슬판', '대로', '대안로', '소로', '갑충로', '問路']) {
      expect(within(main()).getAllByRole('heading', { name }).length, name).toBeGreaterThan(0)
    }
  })

  it('중국점의 색이 뱅커와 플레이어가 아니라고 설명한다', () => {
    show()
    expect(main().textContent).toContain('중국점의 빨강과 파랑은 뱅커와 플레이어를 뜻하지 않아요')
    expect(main().textContent).toContain('규칙적')
  })

  it('예시를 누르면 해당 칸만 강조하고, 다시 누르면 끈다', async () => {
    const user = show()
    const eye = within(main()).getByRole('article', { name: '대안로' })
    const blue = within(eye).getByRole('button', { name: '파랑 칸' })
    await user.click(blue)
    const highlighted = eye.querySelectorAll('[data-highlight]')
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0]!.getAttribute('data-mark')).toBe('blue')
    expect(blue.getAttribute('aria-pressed')).toBe('true')
    await user.click(blue)
    expect(eye.querySelectorAll('[data-highlight]')).toHaveLength(0)
  })

  it('모든 예시가 예시 판 순서에서 뜻에 맞는 칸을 가리킨다', () => {
    const rounds = roundsOfGuide()
    const roads = buildRoads(rounds)
    for (const [road, examples] of Object.entries(GUIDE_EXAMPLES)) {
      for (const { key, find } of examples) {
        const index = find(roads, rounds)
        expect(index, `${road}.${key}`).toBeGreaterThanOrEqual(0)
      }
    }
    for (const road of ['eye', 'small', 'cockroach'] as const) {
      const [red, blue] = GUIDE_EXAMPLES[road]
      expect(roads[road][red!.find(roads, rounds)]!.value).toBe('red')
      expect(roads[road][blue!.find(roads, rounds)]!.value).toBe('blue')
    }
    const turn = GUIDE_EXAMPLES.bigRoad.find((example) => example.key === 'turn')!.find(roads, rounds)
    expect(roads.bigRoad[turn]!.col).toBe(roads.bigRoad[turn - 1]!.col + 1)
    expect(roads.bigRoad[turn]!.value).toBe(roads.bigRoad[turn - 1]!.value)
  })

  it('問路 줄을 누르면 중국점에 미리보기가 생긴다', async () => {
    const user = show()
    const ask = within(main()).getByRole('article', { name: '問路' })
    expect(ask.querySelector('[data-preview]')).toBeNull()
    await user.click(within(ask).getByRole('button', { name: /다음이 뱅커면/ }))
    expect(ask.querySelectorAll('[data-preview]')).toHaveLength(3)
  })
})

describe('필수 고지', () => {
  it.each([
    ['ko', '베팅 기능이 없고 다음 결과를 예측하지 않습니다', '지난 결과는 다음 결과에 영향을 주지 않습니다', '거주 지역의 도박 문제 상담 기관'],
    ['en', 'has no betting features and does not predict', 'Past results have no effect', 'problem gambling'],
    ['zh-Hans', '没有下注功能，也不预测下一局结果', '过去的结果不会影响下一局', '赌博问题咨询机构'],
  ] as const)('%s에 고지, 상담 안내, MIT 원문이 있다', (locale, ...texts) => {
    show('guide', locale)
    for (const text of texts) expect(main().textContent).toContain(text)
    expect(main().textContent).toContain(license('nine-road-baccarat-lab').trim())
  })

  it('글꼴과 React의 라이선스 원문이 있고 눌러 펼친다', async () => {
    const user = show()
    for (const name of ['pretendard', 'noto-sans-sc', 'react', 'nine-road-baccarat-lab']) {
      expect(main().textContent, name).toContain(license(name).trim())
    }
    expect(license('react')).toContain('Meta Platforms')
    const summary = within(main()).getByText('Pretendard', { exact: false, selector: 'summary *' }).closest('summary')!
    const details = summary.closest('details')!
    expect(details.open).toBe(false)
    await user.click(summary)
    expect(details.open).toBe(true)
  })

  it('안드로이드 앱에서는 앱에만 들어가는 라이브러리의 목록과 원문도 보여 준다', async () => {
    render(
      <ServicesContext value={fakeServices({ android: {} }).services}>
        <AboutScreen document="guide" />
      </ServicesContext>,
    )
    await screen.findByText('Capacitor (MIT)')
    for (const name of ['capacitor', 'android-libraries', 'apache-2.0']) expect(main().textContent, name).toContain(license(name).trim())
  })

  it('브라우저에서는 안드로이드 라이브러리를 보이지 않는다', () => {
    show()
    expect(screen.queryByText(/Capacitor|AndroidX/)).toBeNull()
  })

  it('지어낸 상담 기관이나 외부 링크가 없다', () => {
    show()
    expect(document.querySelector('a[target="_blank"], a[href^="http"], a[href^="tel:"]')).toBeNull()
  })

  it('상담 기관 자료가 있으면 새 창 링크를 보여 준다', () => {
    render(
      <ServicesContext value={fakeServices().services}>
        <HelpLine lines={[{ name: 'Example', url: 'https://example.test/' }]} />
      </ServicesContext>,
    )
    const link = screen.getByRole('link', { name: /Example/ })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })
})

describe('약관과 개인정보처리방침', () => {
  it.each(['terms', 'privacy'] as const)('%s는 검토 전 초안이고 시행일이 미정이다', (document) => {
    show(document)
    expect(main().textContent).toContain('검토 전 초안')
    expect(main().textContent).toContain('시행일: 미정')
  })

  it('목차를 누르면 조항으로 이동하고 주소는 그대로다', async () => {
    window.history.replaceState(null, '', '/terms')
    const user = show('terms')
    const section = LEGAL.ko.terms.sections[1]!
    await user.click(within(screen.getByRole('navigation', { name: '목차' })).getByRole('link', { name: section.title }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: section.title }))
    expect(window.location.hash).toBe('')
  })
})
