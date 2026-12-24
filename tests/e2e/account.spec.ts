import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { expectAccessible, openBoard, record, saved } from './helpers.ts'
import { codeFor, newEmail, openDevice, requestCode, signIn, syncNow, useServer } from './server.ts'

useServer()

const visible = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const rows = (page: Page) => page.getByRole('list', { name: '저장된 슈' }).getByRole('listitem')

/** 판 수가 서로 다른 슈 3개를 기록한다. 마지막 슈는 기록 중으로 남는다. */
async function threeShoes(page: Page) {
  await openBoard(page)
  await record(page, 'BPB')
  await saved(page)
  for (const text of ['PPTBP', 'TB']) {
    await visible(page, '새 슈').click()
    await page.getByRole('dialog').getByRole('button', { name: /시작/ }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await record(page, text)
    await saved(page)
  }
}

/** 같은 계정을 쓰는 다른 기기 */
async function otherDevice(browser: Browser, email: string) {
  const page = await openDevice(browser)
  await signIn(page, email)
  await syncNow(page)
  return page
}

test('로그인하면 기기 기록이 올라가고 다른 기기에서 같은 슈가 보인다', async ({ page, browser }) => {
  const email = newEmail()
  await threeShoes(page)
  await signIn(page, email)
  await syncNow(page)

  const pc = await otherDevice(browser, email)
  await pc.getByRole('link', { name: '슈 기록 보기' }).click()
  await expect(rows(pc)).toHaveCount(3)
  for (const count of ['3판', '5판', '2판']) await expect(rows(pc).getByText(count, { exact: true })).toHaveCount(1)
  // 다른 기기의 "기록 중"은 이 기기의 상태가 아니다.
  await expect(rows(pc).getByText('기록 중')).toHaveCount(0)
  await pc.context().close()
})

test('코드 5회 실패: 남은 횟수를 알리고, 그 뒤에는 올바른 코드도 거절한다', async ({ page }) => {
  const email = newEmail()
  await openBoard(page)
  await requestCode(page, email)
  const right = await codeFor(email)
  const wrong = right === '000000' ? '111111' : '000000'
  const input = page.getByRole('textbox', { name: '6자리 코드' })
  const submit = visible(page, '로그인')
  for (const left of [4, 3, 2, 1]) {
    await input.fill(wrong)
    await submit.click()
    await expect(page.getByRole('alert')).toContainText(`${left}번 더 시도할 수 있어요`)
  }
  await expectAccessible(page)
  await input.fill(wrong)
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('새 코드를 받아 주세요')
  await input.fill(right)
  await expect(submit).toBeDisabled()

  // 화면을 다시 열어도 서버가 거절한다.
  const status = await page.evaluate(
    async ([address, code]) => (await fetch('/api/v1/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: address, code }) })).status,
    [email, right],
  )
  expect(status).toBe(400)

  await visible(page, '새 코드 받기').click()
  await expect(page.getByText('새 코드를 보냈어요')).toBeVisible()
  await input.fill(await codeFor(email))
  await submit.click()
  await expect(page.getByRole('heading', { name: '내 계정' })).toBeVisible()
})

test('로그아웃해도 기록이 남고, 그 뒤의 기록은 서버로 가지 않는다', async ({ page }) => {
  await threeShoes(page)
  await signIn(page, newEmail())
  await syncNow(page)
  await visible(page, '로그아웃').click()
  await expect(page.getByRole('textbox', { name: '이메일' })).toBeVisible()
  expect(await page.context().cookies()).toEqual([])

  const requests: string[] = []
  page.on('request', (request) => request.url().includes('/api/') && requests.push(request.url()))
  await page.goto('/')
  await record(page, 'P')
  await saved(page)
  await page.goto('/shoes')
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByText('이 기기에만 저장하고 있어요')).toBeVisible()
  expect(requests).toEqual([])
})

test('계정 삭제: 서버 기록이 지워지고, 남기기로 한 기기 기록은 그대로 있다', async ({ page, browser }) => {
  test.slow()
  const email = newEmail()
  await threeShoes(page)
  await signIn(page, email)
  await syncNow(page)
  const pc = await otherDevice(browser, email)

  await visible(page, '계정 삭제').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('서버에 저장된 슈 기록이 모두 지워져요')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: '계정 삭제' }).click()
  await expect(page.getByRole('textbox', { name: '이메일' })).toBeVisible()
  await page.goto('/shoes')
  await expect(rows(page)).toHaveCount(3)

  // 다른 기기의 세션도 끝난다. 그 기기의 기록은 남는다.
  await pc.goto('/account')
  await expect(pc.getByText('로그인이 만료됐어요. 다시 로그인해 주세요.', { exact: false })).toBeVisible()
  await pc.goto('/shoes')
  await expect(rows(pc)).toHaveCount(3)
  await pc.context().close()

  // 같은 주소로 다시 로그인하면 빈 계정이다.
  const again = await otherDevice(browser, email)
  await again.getByRole('link', { name: '슈 기록 보기' }).click()
  await expect(again.getByText('저장된 슈가 없어요')).toBeVisible()

  // 기록을 남긴 기기에서 다시 로그인하면 그 기록이 모두 새 계정에 올라간다.
  await signIn(page, email)
  await syncNow(page)
  await again.goto('/account')
  await syncNow(again)
  await again.getByRole('link', { name: '슈 기록 보기' }).click()
  await expect(rows(again)).toHaveCount(3)
  await again.context().close()
})

test('로그인이 만료돼도 기록은 계속되고, 다시 로그인하면 이어서 올라간다', async ({ page, browser }) => {
  const email = newEmail()
  await openBoard(page)
  await record(page, 'BP')
  await saved(page)
  await signIn(page, email)
  await syncNow(page)
  await page.context().clearCookies()
  await page.goto('/')
  await record(page, 'T')
  await saved(page)
  await page.goto('/account')
  await expect(page.getByText('로그인이 만료됐어요. 다시 로그인해 주세요.', { exact: false })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '이메일' })).toHaveValue(email)
  await signIn(page, email)
  await syncNow(page)
  const pc = await otherDevice(browser, email)
  await pc.getByRole('link', { name: '슈 기록 보기' }).click()
  await expect(rows(pc)).toHaveCount(1)
  await expect(rows(pc).getByText('3판', { exact: true })).toHaveCount(1)
  await pc.context().close()
})

test('계정 화면은 접근성 위반과 가로 넘침이 없다', async ({ page }) => {
  await openBoard(page)
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: '이메일로 로그인' })).toBeVisible()
  await expectAccessible(page)
  await signIn(page, newEmail())
  await expectAccessible(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})
