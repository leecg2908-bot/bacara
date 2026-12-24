// S-08 떠 있는 창. 시나리오와 기대값은 specs/screens/floating-window.yaml의 tests를 따른다.
// 창의 위치는 운영체제가 옮기므로 확인하지 않는다.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { button, expectAccessible, letters, openBoard, record, roundCount, saved, storedShoes } from './helpers.ts'
import { fakeScreenShare, startRecording } from './screenShare.ts'

test.skip(({ viewport }) => viewport?.width !== 1280, 'PC에서만 여는 창이다')

let errors: string[] = []
test.beforeEach(({ context }) => {
  errors = []
  context.on('weberror', (error) => errors.push(error.error().message))
})
test.afterEach(() => expect(errors).toEqual([]))

/** 자동 시험에서는 창이 기록판 크기로 열리므로 실제로 열리는 320×240px로 맞춘다. */
async function openFloating(page: Page) {
  const [floating] = await Promise.all([page.context().waitForEvent('page'), button(page, '떠 있는 창 열기').click()])
  await floating.setViewportSize({ width: 320, height: 240 })
  return floating
}

const askRows = (page: Page) => page.locator('.ask-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')))
const recent = (page: Page) => page.getByRole('img', { name: /^최근 결과/ })

test('기록판과 같은 상태: 창에서 넣은 판과 기록판에서 되돌린 것이 양쪽에 같이 보인다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPPBPPP')
  const floating = await openFloating(page)
  await expect(recent(floating)).toHaveAccessibleName(/: 플레이어, 플레이어, 뱅커, 플레이어, 플레이어, 플레이어$/)
  const before = await askRows(page)
  expect(before).toHaveLength(2)
  expect(await askRows(floating)).toEqual(before)

  await button(floating, '뱅커').click()
  for (const window of [page, floating]) await roundCount(window, 8)
  await expect(recent(floating)).toHaveAccessibleName(/: 플레이어, 뱅커, 플레이어, 플레이어, 플레이어, 뱅커$/)
  const after = await askRows(page)
  expect(after).not.toEqual(before)
  expect(await askRows(floating)).toEqual(after)
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPPBPPPB')

  await button(page, '되돌리기').click()
  await roundCount(floating, 7)
  expect(await askRows(floating)).toEqual(before)
})

test('크기 바꾸기: 260×180px에서도 세 언어 모두 잘리지 않고 글자가 13px 이상이다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPPTBBPB')
  const floating = await openFloating(page)
  await expectAccessible(floating)
  await page.getByRole('link', { name: '설정', exact: true }).click()

  for (const [language, heading] of [['English', 'Settings'], ['简体中文', '设置'], ['한국어', '설정']] as const) {
    await page.getByRole('radio', { name: language }).check()
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    for (const size of [{ width: 320, height: 240 }, { width: 260, height: 180 }]) {
      await floating.setViewportSize(size)
      const found = await floating.evaluate(() => {
        const outside = ({ left, top, right, bottom }: DOMRect) => left < -0.5 || top < -0.5 || right > innerWidth + 0.5 || bottom > innerHeight + 0.5
        const problems: string[] = []
        const parts = [...document.querySelectorAll('button, .ask-row, [role="img"]')]
        for (const part of parts) if (outside(part.getBoundingClientRect())) problems.push(`창 밖: ${part.getAttribute('aria-label') ?? part.textContent}`)
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        while (texts.nextNode()) {
          const parent = texts.currentNode.parentElement
          if (!parent || !texts.currentNode.textContent?.trim() || parent.closest('.visually-hidden, svg')) continue
          const range = document.createRange()
          range.selectNodeContents(texts.currentNode)
          if (outside(range.getBoundingClientRect())) problems.push(`글자가 창 밖: ${texts.currentNode.textContent}`)
          if (parent.scrollWidth > parent.clientWidth + 1 && getComputedStyle(parent).overflowX !== 'visible') problems.push(`글자가 잘림: ${texts.currentNode.textContent}`)
          if (Number.parseFloat(getComputedStyle(parent).fontSize) < 13) problems.push(`13px보다 작음: ${texts.currentNode.textContent}`)
        }
        return { problems, parts: parts.length }
      })
      expect(found.problems, `${language} ${size.width}×${size.height}`).toEqual([])
      expect(found.parts).toBeGreaterThanOrEqual(8)
    }
  }
})

test('인터넷이 없어도 제 모습으로 열리고 기록할 수 있다', async ({ page, context }) => {
  await openBoard(page)
  await record(page, 'BPPTBBPB')
  await saved(page)
  await context.setOffline(true)
  const floating = await openFloating(page)
  // 스타일이 없으면 로드가 수천 픽셀로 늘어난다.
  expect(await floating.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(240)
  await button(floating, '뱅커').click()
  await roundCount(page, 9)
})

test('확인 요청 알림: 화면과 기록이 달라지면 알리고, 누르면 기록판의 확인 요청이 열린다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTB')
  const floating = await openFloating(page)
  await expect(floating.getByRole('button', { name: /^자동 기록 중/ })).toBeVisible()

  await page.getByRole('link', { name: '설정', exact: true }).click()
  await screen.show('BPBTB')
  const status = floating.getByRole('button', { name: /^확인이 필요해요/ })
  await expect(status).toBeVisible({ timeout: 15_000 })
  await expect(status).toContainText('기록판 열기')
  await expectAccessible(floating)
  await status.click()
  await expect(page.getByRole('dialog', { name: '확인이 필요해요' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '기록판' })).toBeAttached()
})

test('새 슈가 저절로 시작돼도 두 창에서 쓰던 버튼에 초점이 남는다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTB')
  const floating = await openFloating(page)
  const bankers = [page, floating].map((window) => button(window, '뱅커'))
  for (const banker of bankers) await banker.focus()
  await screen.show('')
  await expect(page.getByText('새 슈를 시작했어요', { exact: true })).toBeVisible({ timeout: 15_000 })
  for (const banker of bankers) await expect(banker).toBeFocused()
})

test('기록판을 닫음: 떠 있는 창도 닫히고 기록은 저장되어 있다', async ({ page, context }) => {
  await openBoard(page)
  const floating = await openFloating(page)
  await button(floating, '플레이어').click()
  await saved(page)
  await page.close()
  await expect.poll(() => floating.isClosed()).toBe(true)

  const next = await context.newPage()
  await next.goto('/')
  await roundCount(next, 1)
  await expect(button(next, '떠 있는 창 열기')).toBeVisible()
})

test('열기를 두 번 클릭해도 창이 열린 채로 있다', async ({ page }) => {
  await openBoard(page)
  const opened = page.context().waitForEvent('page')
  // 누름과 뗌 사이가 0.1초씩이라 두 번째 클릭은 창이 열린 뒤에 온다.
  await button(page, '떠 있는 창 열기').click({ clickCount: 2, delay: 100 })
  const floating = await opened
  await roundCount(floating, 0)
  await expect(button(page, '떠 있는 창 닫기')).toBeVisible()
  expect(floating.isClosed()).toBe(false)
})

test('버튼으로 닫거나 창을 직접 닫으면 다시 열 수 있다', async ({ page }) => {
  await openBoard(page)
  const first = await openFloating(page)
  await button(page, '떠 있는 창 닫기').click()
  await expect.poll(() => first.isClosed()).toBe(true)
  const second = await openFloating(page)
  await second.close()
  await expect(button(page, '떠 있는 창 열기')).toBeVisible()
})
