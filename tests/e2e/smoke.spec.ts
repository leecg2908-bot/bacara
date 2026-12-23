import { expect, test } from '@playwright/test'
import { expectAccessible } from './helpers.ts'

test('앱이 오류 없이 열린다', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached()
  await expectAccessible(page)
  expect(errors).toEqual([])
})

test('개발용 데모는 운영 빌드에 없다', async ({ page }) => {
  await page.goto('/demo')
  await expect(page.getByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeVisible()
})
