import { expect, test } from '@playwright/test'
import { openBoard, record, roundCount, saved } from './helpers.ts'

test('인터넷이 없어도 기록하고, 새로고침해도 기록이 남는다', async ({ page, context }) => {
  await openBoard(page)
  await record(page, 'BPB')
  await saved(page)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

  await context.setOffline(true)
  await page.reload()
  await roundCount(page, 3)
  await record(page, 'P')
  await saved(page)
  await page.reload()
  await roundCount(page, 4)

  // 아직 열지 않은 화면과 약관도 열린다.
  for (const [path, heading] of [['/shoes', '슈 기록'], ['/settings', '설정'], ['/terms', '안내와 약관']] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  }
  await expect(page.getByText('검토 전 초안').first()).toBeVisible()
})

test('홈 화면에 설치할 수 있다', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  const devtools = await page.context().newCDPSession(page)
  const { url, errors } = await devtools.send('Page.getAppManifest')
  expect(new URL(url).pathname).toBe('/manifest.webmanifest')
  expect(errors).toEqual([])
  expect((await devtools.send('Page.getInstallabilityErrors')).installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== 'in-incognito')).toEqual([])
})

test('API 요청은 서비스 워커가 저장하지 않는다', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await page.evaluate(() => fetch('/api/health').catch(() => undefined))
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname)
    return urls
  })
  expect(cached).toContain('/')
  expect(cached.filter((path) => path.startsWith('/api'))).toEqual([])
})
