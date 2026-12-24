// 안드로이드 앱의 화면 흐름. 시나리오와 기대값은 specs/screens/capture.yaml과 floating-window.yaml의 안드로이드 항목을 따른다.
// 앱의 코틀린 쪽은 흉내 낸 것이므로 실제 기기에서 확인한 것이 아니다 (docs/validation/android-devices.md).
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { androidShell, floatWindow, goLive } from './androidShell.ts'
import { button, expectAccessible, letters, nextStep, openBoard, record, roundCount, saved, storedShoes } from './helpers.ts'

test.skip(({ viewport }) => viewport?.width !== 360, '휴대폰에서만 쓰는 앱이다')

let errors: string[] = []
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
})
test.afterEach(() => expect(errors).toEqual([]))

const inWindow = (page: Page, name: string) => floatWindow(page).getByRole('button', { name, exact: true })
const recorded = (page: Page) => expect.poll(async () => letters((await storedShoes(page)).at(-1)))
/** 창의 상태. 누르면 앱의 기록판으로 돌아간다. */
const status = (page: Page, name: RegExp) => floatWindow(page).getByRole('button', { name })

test('권한을 거절해도 직접 입력할 수 있고, 허용하고 돌아오면 화면 선택으로 이어진다', async ({ page }) => {
  const android = await androidShell(page)
  await openBoard(page)
  await android.allowOverlay(false)
  await button(page, '자동 인식 시작').click()
  await expect(page.getByRole('heading', { name: '먼저 권한을 허용해 주세요' })).toBeVisible()
  await expect(button(page, '화면 선택')).toHaveCount(0)
  await expectAccessible(page)

  await button(page, '권한 설정 열기').click()
  await expect(page.getByText('허용하지 않아도 결과를 직접 입력할 수 있어요')).toBeVisible()
  expect(android.calls.map(({ method }) => method)).toEqual(['allowOverlay'])
  await page.getByRole('link', { name: '직접 입력하기' }).click()
  await record(page, 'BPT')
  await roundCount(page, 3)
  await saved(page)

  await button(page, '자동 인식 시작').click()
  await button(page, '권한 설정 열기').click()
  await android.allowOverlay(true)
  await expect(button(page, '화면 선택')).toBeVisible()
})

test('라이브 앱 위의 창에서 로드 판을 찾아 시작하고, 창이 가리면 멈췄다가 비켜나면 이어서 기록한다', async ({ page }) => {
  test.slow()
  const android = await androidShell(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  await goLive(page, android, 'BPPTB')

  // 시작을 누르기 전에는 기록이 바뀌지 않는다.
  await expect(floatWindow(page).getByText('화면에서 5판을 읽었어요')).toBeVisible({ timeout: 20_000 })
  expect(await storedShoes(page)).toEqual([])
  await expectAccessible(page)
  await inWindow(page, '자동 기록 시작').click()
  await expect(status(page, /^자동 기록 중 5판/)).toBeVisible()
  await recorded(page).toBe('BPPTB')
  android.show('BPPTBB')
  await recorded(page).toBe('BPPTBB')

  android.coverBoard()
  android.show('BPPTBBP')
  await expect(floatWindow(page).getByRole('alert')).toContainText('창이 로드를 가려서 기록을 멈췄어요')
  await expect(status(page, /^잠시 멈췄어요/)).toBeVisible()
  await expectAccessible(page)
  // 가려진 동안 판이 더 나와도 넣지 않는다.
  await page.waitForTimeout(3000)
  expect(letters((await storedShoes(page)).at(-1))).toBe('BPPTBB')
  await floatWindow(page).getByRole('alert').getByRole('button', { name: '창 옮기기' }).click()
  // 읽고 있는 로드 판의 자리를 함께 알려 그 자리를 피하게 한다.
  expect(android.calls.at(-1)?.options.board).toMatch(/^(0?\.\d+,){3}0?\.\d+$/)
  await expect(floatWindow(page).getByRole('alert')).toHaveCount(0)
  await recorded(page).toBe('BPPTBBP')

  // 앱으로 돌아오면 같은 기록이 보이고, 앱이 화면을 가리는 동안은 멈췄다고 알린다.
  await status(page, /^자동 기록 중 7판/).click()
  await expect(floatWindow(page)).toHaveCount(0)
  await roundCount(page, 7)
  await expect(page.getByRole('status').filter({ hasText: '잠시 멈췄어요' })).toBeVisible()
  await expectAccessible(page)
  android.show('BPPTBBPP')
  await button(page, '라이브 앱으로').click()
  await recorded(page).toBe('BPPTBBPP')

  // 읽는 중에 창을 닫으려면 한 번 더 확인한다.
  await inWindow(page, '닫기').click()
  await expect(floatWindow(page).getByRole('alert')).toHaveText('자동 인식을 끄고 닫을까요?')
  await inWindow(page, '취소').click()
  await expect(status(page, /^자동 기록 중 8판/)).toBeVisible()
  await inWindow(page, '닫기').click()
  await inWindow(page, '닫기').click()
  await expect.poll(() => android.calls.map(({ method }) => method)).toContain('closeWindow')
  expect(android.calls.map(({ method }) => method)).toContain('stop')
})

test('창에서 앱으로 돌아오면 마지막 라이브 화면으로 위치와 결과를 확인하고 시작할 수 있다', async ({ page }) => {
  const android = await androidShell(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  await goLive(page, android, 'BPPTB')
  await expect(floatWindow(page).getByText('화면에서 5판을 읽었어요')).toBeVisible({ timeout: 20_000 })
  await status(page, /^읽은 결과가 맞는지 확인해 주세요/).click()

  await expect(page.getByRole('heading', { name: '화면에서 5판을 읽었어요' })).toBeVisible()
  await button(page, '위치 다시 맞추기').click()
  await expect(page.getByRole('heading', { name: '로드 위치를 맞춰 주세요' })).toBeVisible()
  // 앱이 화면을 가려 새 장면은 오지 않지만 마지막으로 받은 라이브 화면이 보인다.
  await expect.poll(() => page.locator('video').evaluate(countColors)).toBeGreaterThan(20)
  await expectAccessible(page)
  await button(page, '이 위치로 결과 확인').click()
  await nextStep(page)
  await button(page, '자동 기록 시작').click()
  await roundCount(page, 5)
  await button(page, '라이브 앱으로').click()
  android.show('BPPTBP')
  await recorded(page).toBe('BPPTBP')
})

/** 미리보기에 실제로 그려진 색의 수. 비어 있으면 0이나 1이다. */
function countColors(video: HTMLElement | SVGElement) {
  if (!(video instanceof HTMLVideoElement) || video.videoWidth === 0) return 0
  const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
  const context = canvas.getContext('2d')
  context?.drawImage(video, 0, 0)
  return new Set(new Uint32Array(context?.getImageData(0, 0, canvas.width, canvas.height).data.buffer ?? new ArrayBuffer(0))).size
}

test('휴대폰을 잠가 끊기면 이유를 알리고, 다시 연결할 때 화면을 새로 고른다', async ({ page }) => {
  test.slow()
  const android = await androidShell(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  await goLive(page, android, 'BPPTB')
  await inWindow(page, '자동 기록 시작').click({ timeout: 20_000 })
  await recorded(page).toBe('BPPTB')

  await android.endCapture('locked')
  await expect(page.getByText('휴대폰을 잠가서 화면 공유가 끝났어요.')).toBeVisible()
  await roundCount(page, 5)
  await page.getByRole('link', { name: '다시 연결' }).click()
  await expect(page.getByText('휴대폰을 잠가서 화면 공유가 끝났어요.')).toBeVisible()
  // 저장해 둔 자리를 쓰므로 놓친 판까지 읽고 바로 시작할 수 있다.
  await goLive(page, android, 'BPPTBBP')
  expect(android.calls.filter(({ method }) => method === 'start')).toHaveLength(2)
  await expect(floatWindow(page).getByText('화면에서 7판을 읽었어요')).toBeVisible({ timeout: 20_000 })
  await inWindow(page, '자동 기록 시작').click()
  await recorded(page).toBe('BPPTBBP')
})

test('자동 기록 중에 앱이 꺼졌으면 다시 열 때 끊긴 것을 알린다', async ({ page }) => {
  const android = await androidShell(page)
  android.cutBefore()
  await openBoard(page)
  await expect(page.getByText('화면 연결이 끊겼어요')).toBeVisible()
  await expect(page.getByText('안드로이드가 화면 공유를 끝냈어요.')).toBeVisible()
  await expectAccessible(page)
  await button(page, '수동으로 계속').click()
  await expect(page.getByText('화면 연결이 끊겼어요')).toBeHidden()
  await record(page, 'B')
  await roundCount(page, 1)
})

test('화면을 고르지 않으면 기록판으로 돌아가 직접 입력할 수 있다', async ({ page }) => {
  const android = await androidShell(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  android.answerNext('cancel')
  await button(page, '화면 선택').click()
  await expect(page).toHaveURL('/')
  await record(page, 'B')
  await roundCount(page, 1)
})

test('내보낸 파일은 앱이 저장하고, 저장할 곳을 고르지 않으면 아무 말도 하지 않는다', async ({ page }) => {
  const android = await androidShell(page)
  await openBoard(page)
  await record(page, 'BPT')
  await saved(page)
  await button(page, '메뉴 열기').click()
  await page.getByRole('link', { name: '설정', exact: true }).click()
  const save = button(page, '전체 내보내기')

  android.saveNext('cancel')
  await save.click()
  await expect.poll(() => android.calls.at(-1)?.method).toBe('saveFile')
  await expect(save).toBeEnabled()
  await expect(page.getByText('파일로 저장했어요')).toHaveCount(0)
  await expect(page.getByText('파일로 저장하지 못했어요')).toHaveCount(0)

  android.saveNext('fail')
  await save.click()
  await expect(page.getByText('파일로 저장하지 못했어요')).toBeVisible()
  android.saveNext('save')
  await save.click()
  await expect(page.getByText('파일로 저장했어요')).toBeVisible()
  const { name, content, type } = android.calls.at(-1)?.options ?? {}
  expect(name).toMatch(/\.json$/)
  expect(type).toBe('application/json')
  const [shoe] = (JSON.parse(String(content)) as { shoes: { rounds: { rounds: { w: string }[] } }[] }).shoes
  expect(shoe?.rounds.rounds.map(({ w }) => w).join('')).toBe('BPT')
})

test('앱에는 계정 화면으로 가는 길과 서비스 워커가 없고, 앱 밖으로 요청하지 않는다', async ({ page, baseURL }) => {
  const outside: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin !== baseURL && !['blob:', 'data:'].includes(url.protocol)) outside.push(request.url())
    if (url.pathname.startsWith('/api')) outside.push(request.url())
  })
  await androidShell(page)
  await openBoard(page)
  await record(page, 'BP')
  await saved(page)
  await button(page, '메뉴 열기').click()
  await expect(page.locator('a[href="/account"]')).toHaveCount(0)
  for (const name of ['슈 기록', '설정'] as const) {
    await page.getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(page.locator('a[href="/account"]')).toHaveCount(0)
  }
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then(({ length }) => length))).toBe(0)
  expect(outside).toEqual([])
})
