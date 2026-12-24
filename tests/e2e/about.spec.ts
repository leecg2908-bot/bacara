// S-07 안내와 약관. 시나리오와 기대값은 specs/screens/about.yaml의 tests를 따른다.
import { readFileSync } from 'node:fs'
import { expect, test as base } from '@playwright/test'
import type { Page } from '@playwright/test'
import { expectAccessible, nextStep, openBoard } from './helpers.ts'

const test = base.extend<{ noPageErrors: void }>({
  noPageErrors: [
    async ({ context }, use) => {
      const errors: string[] = []
      context.on('weberror', (error) => errors.push(error.error().message))
      await use()
      expect(errors, '페이지 오류').toEqual([])
    },
    { auto: true },
  ],
})

const license = (name: string) => readFileSync(new URL(`../../LICENSES/${name}.txt`, import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()

const h2 = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })
const pathname = (page: Page) => new URL(page.url()).pathname

async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
  expect(scroll, '가로 넘침').toBeLessThanOrEqual(client)
}

test('바로 접속: /privacy를 직접 열고 뒤로를 누르면 기록판으로 간다', async ({ page }) => {
  await page.goto('/privacy')
  await expect(h2(page, '개인정보처리방침')).toBeVisible()
  await expect(page.getByText('1. 저장하는 정보').first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: '뒤로' }).click()
  expect(pathname(page)).toBe('/')
  // 처음 온 사람이므로 기록판 위에 첫 방문 안내가 열린다.
  await expect(page.getByRole('dialog', { name: '시작하기 전에' })).toBeVisible()
})

test('탭을 바꾼 뒤에도 뒤로 버튼은 안내에 들어오기 전 화면으로 간다', async ({ page }) => {
  await page.goto('/privacy')
  const tabs = page.getByRole('navigation', { name: '문서' })
  await tabs.getByRole('link', { name: '이용약관' }).click()
  await tabs.getByRole('link', { name: '안내' }).click()
  await page.getByRole('button', { name: '뒤로' }).click()
  await expect.poll(() => pathname(page)).toBe('/')

  await page.getByRole('button', { name: /시작하기$/ }).click()
  await nextStep(page)
  await page.getByRole('contentinfo').getByRole('link', { name: '이용약관' }).click()
  await expect(h2(page, '이용약관')).toBeVisible()
  await tabs.getByRole('link', { name: '개인정보처리방침' }).click()
  await expect(h2(page, '개인정보처리방침')).toBeVisible()
  await page.getByRole('button', { name: '뒤로' }).click()
  await expect.poll(() => pathname(page)).toBe('/')
  await expect(page.getByRole('heading', { level: 1, name: '기록판' })).toBeAttached()
})

const LANGUAGES = [
  {
    browser: 'ko-KR',
    lang: 'ko',
    notice: '베팅 기능이 없고 다음 결과를 예측하지 않습니다.',
    help: '도박 문제 상담 기관에 도움을 받을 수 있습니다.',
    color: '중국점의 빨강과 파랑은 뱅커와 플레이어를 뜻하지 않아요',
    tabs: ['안내', '이용약관', '개인정보처리방침'],
    draft: '검토 전 초안',
  },
  {
    browser: 'en-US',
    lang: 'en',
    notice: 'It has no betting features and does not predict the next result.',
    help: 'a problem gambling support service where you live can help.',
    color: 'Red and blue on the derived roads do not mean Banker and Player',
    tabs: ['Guide', 'Terms', 'Privacy'],
    draft: 'Draft, not yet reviewed',
  },
  {
    browser: 'zh-CN',
    lang: 'zh-Hans',
    notice: '没有下注功能，也不预测下一局结果。',
    help: '可以向所在地区的赌博问题咨询机构寻求帮助。',
    color: '下三路的红和蓝并不代表庄和闲',
    tabs: ['说明', '使用条款', '隐私政策'],
    draft: '审核前草案',
  },
]

for (const language of LANGUAGES) {
  test.describe(language.lang, () => {
    test.use({ locale: language.browser })

    test(`필수 고지: /about에 고지, 상담 안내, MIT 원문이 모두 있다 (${language.lang})`, async ({ page }) => {
      await page.goto('/about')
      await expect(page.locator('html')).toHaveAttribute('lang', language.lang)
      await expect(page.getByText(language.notice)).toBeVisible()
      await expect(page.getByText(language.help)).toBeVisible()
      await expect(page.getByText(language.color)).toBeVisible()

      for (const [name, file] of [
        ['nine-road-baccarat-lab (MIT)', 'nine-road-baccarat-lab'],
        ['Pretendard (OFL-1.1)', 'pretendard'],
        ['Noto Sans SC (OFL-1.1)', 'noto-sans-sc'],
        ['React (react, react-dom, scheduler) (MIT)', 'react'],
      ] as const) {
        const item = page.locator('details', { hasText: name })
        const text = item.locator('pre')
        await expect(text).toBeHidden()
        await item.locator('summary').click()
        await expect(text).toBeVisible()
        expect((await text.textContent())!.replaceAll('\r\n', '\n').trim()).toBe(license(file))
      }
      // 원문을 모두 펼친 상태에서 확인한다.
      await expectNoHorizontalOverflow(page)
    })

    test(`세 탭을 눌러 오가며 본문이 보이고 가로로 넘치지 않는다 (${language.lang})`, async ({ page }) => {
      await page.goto('/about')
      for (const [index, path] of ['/about', '/terms', '/privacy'].entries()) {
        const tab = page.locator('.about-tabs').getByRole('link', { name: language.tabs[index]!, exact: true })
        await tab.click()
        await expect(tab).toHaveAttribute('aria-current', 'page')
        expect(pathname(page)).toBe(path)
        if (index > 0) {
          await expect(h2(page, language.tabs[index]!)).toBeVisible()
          await expect(page.getByText(language.draft, { exact: true })).toBeVisible()
        }
        await expectNoHorizontalOverflow(page)
      }
    })

    for (const path of ['/about', '/terms', '/privacy']) {
      test(`axe 위반 0건: ${path} (${language.lang})`, async ({ page }) => {
        await page.goto(path)
        await expect(page.locator('.about-tabs')).toBeVisible()
        await expectAccessible(page)
      })
    }
  })
}

test('예시를 누르면 해당 칸만 진하게 남고, 목차를 누르면 조항으로 간다', async ({ page }) => {
  await page.goto('/about')
  const article = page.getByRole('article', { name: '대로', exact: true })
  await article.getByRole('button', { name: '새 열' }).click()
  await expect(article.locator('[data-highlight]')).toHaveCount(1)
  await expect.poll(() => article.locator('[data-mark]').evaluateAll((all) => all.filter((mark) => getComputedStyle(mark).opacity === '1').length)).toBe(1)

  await page.goto('/privacy')
  const toc = page.getByRole('navigation', { name: '목차' })
  await toc.getByRole('link', { name: '6. 아직 정하지 않은 것' }).click()
  const clause = page.getByRole('heading', { level: 3, name: '6. 아직 정하지 않은 것' })
  await expect(clause).toBeFocused()
  await expect(clause).toBeInViewport()
  expect(new URL(page.url()).hash).toBe('')
})

test('오프라인: 한 번 접속한 뒤 인터넷 없이 /terms를 열면 약관 본문이 보인다', async ({ page, context }) => {
  await openBoard(page)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  await context.setOffline(true)

  await page.goto('/terms')
  await expect(h2(page, '이용약관')).toBeVisible()
  await expect(page.getByText('바카라 게임의 결과를 직접 입력하거나 사용자가 고른 화면에서 읽어 기록하고, 로드로 정리해 보여 주는 도구입니다.')).toBeVisible()
  await expect(page.getByText('운영자 정보, 문의처, 이용 연령, 책임 범위, 약관 변경 절차, 시행일은 법률 검토 후 정합니다.')).toBeVisible()
  await expect(page.locator('.about-clause')).toHaveCount(5)
})
