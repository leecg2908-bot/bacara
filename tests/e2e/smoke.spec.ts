import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('빈 앱이 오류 없이 열린다', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations).toEqual([])
  expect(errors).toEqual([])
})
