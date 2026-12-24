// 실제 API를 쓰는 시험의 공통 부분. 서버는 scripts/e2e-server.mjs가 띄운다.
import { randomInt, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { openBoard } from './helpers.ts'

const port = Number(process.env.E2E_SERVER_PORT ?? 4174)
export const SERVER_URL = `http://127.0.0.1:${port}`

/** 요청 제한은 접속 주소마다 센다. 시험끼리 영향을 주지 않게 기기마다 다른 주소를 쓴다. */
const newDevice = () => ({ baseURL: SERVER_URL, extraHTTPHeaders: { 'cf-connecting-ip': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` } })

/** 부른 파일이나 describe의 시험을 실제 서버로 돌린다. */
export function useServer() {
  test.use({
    baseURL: SERVER_URL,
    // eslint-disable-next-line no-empty-pattern
    extraHTTPHeaders: async ({}, use) => use(newDevice().extraHTTPHeaders),
  })
}

/** 저장소와 쿠키를 나누지 않는 다른 기기를 연다. */
export async function openDevice(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ ...newDevice(), locale: 'ko-KR' })).newPage()
  await openBoard(page)
  return page
}

export const newEmail = () => `e2e-${randomUUID()}@example.com`

export async function codeFor(email: string): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port + 1}/?to=${encodeURIComponent(email)}`)
  expect(response.status).toBe(200)
  return response.text()
}

export async function requestCode(page: Page, email: string) {
  await page.goto('/account')
  await page.getByRole('textbox', { name: '이메일' }).fill(email)
  await page.getByRole('button', { name: '코드 받기' }).click()
  await expect(page.getByRole('textbox', { name: '6자리 코드' })).toBeFocused()
}

export async function signIn(page: Page, email: string) {
  await requestCode(page, email)
  await page.getByRole('textbox', { name: '6자리 코드' }).fill(await codeFor(email))
  await page.getByRole('button', { name: '로그인', exact: true }).click()
  await expect(page.getByRole('heading', { name: '내 계정' })).toBeVisible()
}

/** 바로 맞추고 끝날 때까지 기다린다. 계정 화면에서 부른다. */
export async function syncNow(page: Page) {
  const button = page.getByRole('button', { name: '지금 동기화' })
  // 자동 동기화가 막 시작돼 버튼이 꺼지는 순간이면 다시 누른다.
  await expect(async () => {
    const done = page.waitForResponse((response) => response.url().includes('/api/v1/shoes') && response.request().method() === 'GET', { timeout: 5000 })
    await Promise.all([done, button.click({ timeout: 5000 })])
  }).toPass()
  await expect(button).toBeEnabled()
  await expect(page.getByText(/마지막 동기화/)).toBeVisible()
  await expect(page.getByText(/올리지 않은 변경/)).toHaveCount(0)
}
