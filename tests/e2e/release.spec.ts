// P6-T1.1 출시 전 전체 점검. 화면별 시나리오는 각 화면의 spec에 있고, 여기서는 모든 화면에 걸친 조건을 본다.
// 실제 배포와 같은 보안 헤더와 API가 있는 서버에서 돌린다. 결과는 docs/validation/release-qa.md에 적는다.
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { byKeyboard, expectAccessible, openBoard, record, roundCount, saved } from './helpers.ts'
import { fakeScreenShare, startRecording } from './screenShare.ts'
import { codeFor, newEmail, signIn, syncNow, useServer } from './server.ts'

useServer()

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
})
test.afterEach(() => expect(errors).toEqual([]))

const LANGUAGES = [
  { lang: 'ko', radio: '한국어', accept: /시작하기$/ },
  { lang: 'en', radio: 'English', accept: /Start$/ },
  { lang: 'zh-Hans', radio: '简体中文', accept: /开始使用$/ },
]
const PATHS = ['/', '/capture', '/shoes', '/settings', '/account', '/about', '/terms', '/privacy']
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, ...(typeof name === 'string' && { exact: true }) })
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** 기록이 있는 슈의 상세 주소 */
async function detailPath(page: Page) {
  await page.goto('/shoes')
  return (await page.getByRole('listitem').getByRole('link').first().getAttribute('href'))!
}

test.describe('3개 언어', () => {
  for (const { lang, radio, accept } of LANGUAGES) {
    test(`모든 화면의 언어, 제목, 접근성, 폭 (${lang})`, async ({ page }) => {
      test.slow()
      await page.goto('/')
      await page.getByRole('radio', { name: radio }).check()
      await page.getByRole('button', { name: accept }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      for (const key of 'bpptbbpbppbb') await page.keyboard.press(key)
      await expect(page.locator('.road-beadPlate [data-mark]')).toHaveCount(12)
      const detail = await detailPath(page)
      for (const path of [...PATHS, detail]) {
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1)
        await expect(page.locator('html'), path).toHaveAttribute('lang', lang)
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        const text = await page.locator('body').innerText()
        if (lang === 'en') expect(text.match(/[가-힣]+/g)?.filter((word) => word !== '한국어') ?? [], path).toEqual([])
        if (lang === 'zh-Hans') expect(text.match(/[가-힣]+/g)?.filter((word) => word !== '한국어') ?? [], path).toEqual([])
        expect(text, path).not.toMatch(/\{\w+\}|undefined|NaN/)
        expect(await overflow(page), path).toBeLessThanOrEqual(0)
        await expectAccessible(page)
      }
    })
  }
})

test.describe('200% 확대', () => {
  /** 글자가 잘리지 않고, 화면 안에 있고, 다른 요소에 덮이지 않는다. */
  async function expectWhole(target: Locator, name: string) {
    await expect(target, name).toBeVisible()
    // 글꼴이 바뀌거나 대화상자가 움직이는 동안에는 자리가 변한다.
    await target.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map(({ finished }) => finished)]).then(() => undefined))
    await target.evaluate((element) => element.scrollIntoView({ block: 'nearest' }))
    const problem = await target.evaluate((element) => {
      const { left, right, top, bottom, width } = element.getBoundingClientRect()
      if (left < -0.5 || right > innerWidth + 0.5 || top < -0.5 || bottom > innerHeight + 0.5) return `화면 밖: ${[left, right, top, bottom].map(Math.round).join()} / ${innerWidth}×${innerHeight}`
      for (const box of [element, ...element.querySelectorAll('*')]) {
        const { overflowX, textOverflow } = getComputedStyle(box)
        if (box instanceof HTMLElement && box.scrollWidth > box.clientWidth + 1 && (overflowX !== 'visible' || textOverflow === 'ellipsis') && box.clientWidth > 1) return `글자가 잘림: ${box.className}`
      }
      const range = document.createRange()
      range.selectNodeContents(element)
      const text = range.getBoundingClientRect()
      if (text.width > width + 1) return `글자가 버튼 밖으로 나감: ${Math.round(text.width)} > ${Math.round(width)}`
      const middle = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      return element.contains(middle) ? null : `덮임: ${middle?.className}`
    })
    expect(problem, name).toBeNull()
  }

  const ZOOMS = [
    // PC 1280×800을 200%로 확대하면 640×400이다.
    { name: 'PC 브라우저 확대', size: { width: 640, height: 400 }, text: 1 },
    { name: '휴대폰 글자 크기 200%', size: { width: 360, height: 740 }, text: 2 },
  ]
  for (const { name, size, text } of ZOOMS) {
    for (const { lang, radio, accept } of LANGUAGES) {
      test(`입력 버튼과 상태가 잘리지 않는다: ${name} (${lang})`, async ({ page }, info) => {
        test.skip(info.project.name !== 'phone', '화면 크기를 직접 정하므로 한 번만 확인한다')
        await page.setViewportSize(size)
        await page.addInitScript((scale) => {
          if (scale !== 1) addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = `${scale * 100}%`))
        }, text)
        await page.goto('/')
        await page.getByRole('radio', { name: radio }).check()
        await expectWhole(page.getByRole('button', { name: accept }), '시작하기')
        await page.getByRole('button', { name: accept }).click()
        await expect(page.getByRole('dialog')).toBeHidden()
        for (const key of 'bpt') await page.keyboard.press(key)

        const panel = page.locator('.input-panel')
        await expect(panel.getByRole('button')).toHaveCount(6)
        for (const item of await panel.getByRole('button').all()) await expectWhole(item, (await item.innerText()).replace(/\s+/g, ' '))
        await expectWhole(page.locator('.save-state'), '저장 상태')
        await expect(page.locator('.road-beadPlate [data-mark]')).toHaveCount(3)
        for (const path of [...PATHS, await detailPath(page)]) {
          await page.goto(path)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          expect(await overflow(page), path).toBeLessThanOrEqual(0)
        }
      })
    }
  }
})

test('영어로 글자를 200%로 키우고 100판을 넘겨도, 저장하지 못했다는 상태가 화면 안에 다 보인다', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', '화면 크기를 직접 정하므로 한 번만 확인한다')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '200%')))
  await page.goto('/')
  await page.getByRole('radio', { name: 'English' }).check()
  await page.getByRole('button', { name: /Start$/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  for (let count = 0; count < 110; count += 1) await page.keyboard.press('bp'[count % 2]!)
  await expect(page.locator('.save-state')).toHaveText('Saved')
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  await page.keyboard.press('b')
  const state = page.locator('.save-failed')
  await expect(state).toHaveText('Not saved')
  const { x, width } = (await state.boundingBox())!
  expect(x + width).toBeLessThanOrEqual(320)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
})

test('느린 4G 휴대폰에서 첫 화면(LCP)이 2.5초 안에 보인다', async ({ browser }, info) => {
  test.skip(info.project.name !== 'phone', '휴대폰 조건에서만 확인한다')
  test.setTimeout(150_000)
  const measure = async (path: string, locale: string) => {
    const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL!, locale, isMobile: true, deviceScaleFactor: 3, serviceWorkers: 'block' })
    const page = await context.newPage()
    const devtools = await context.newCDPSession(page)
    // Lighthouse의 휴대폰 기본 조건: 1.6Mbps, 왕복 150ms, CPU 4배 느림
    await devtools.send('Network.enable')
    await devtools.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 })
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.goto(path, { waitUntil: 'networkidle' })
    const time = await page.evaluate(
      () => new Promise<number>((done) => new PerformanceObserver((list) => done(list.getEntries().at(-1)!.startTime)).observe({ type: 'largest-contentful-paint', buffered: true })),
    )
    await context.close()
    return Math.round(time)
  }
  const results: Record<string, number> = {}
  for (const [path, locale] of [['/', 'ko-KR'], ['/', 'en-US'], ['/', 'zh-CN'], ['/capture', 'ko-KR'], ['/shoes', 'ko-KR'], ['/settings', 'ko-KR'], ['/about', 'ko-KR'], ['/account', 'ko-KR']] as const) {
    // 다른 시험이 CPU를 쓰면 느려지기만 하므로 넘었을 때만 다시 잰다.
    let time = await measure(path, locale)
    for (let retry = 0; retry < 2 && time > 2500; retry += 1) time = Math.min(time, await measure(path, locale))
    results[`${path} ${locale}`] = time
  }
  info.annotations.push({ type: 'LCP(ms)', description: JSON.stringify(results) })
  console.log('LCP(ms)', JSON.stringify(results))
  for (const [name, time] of Object.entries(results)) expect(time, name).toBeLessThanOrEqual(2500)
})

test('보안 정책이 화면 판독과 떠 있는 창을 막지 않는다', async ({ page }, info) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPB')
  await roundCount(page, 4)
  await screen.show('BPPBP')
  await roundCount(page, 5)
  if (info.project.name !== 'desktop') return

  const [floating] = await Promise.all([page.context().waitForEvent('page'), button(page, '떠 있는 창 열기').click()])
  await roundCount(floating, 5)
  // 정책이 창의 스타일을 막으면 버튼에 색이 없다.
  const color = (window: Page) => button(window, '뱅커').evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(await color(floating)).toBe(await color(page))
})

test('보안 정책이 로컬 영상(blob:) 읽기를 막지 않는다', async ({ page }) => {
  await openBoard(page)
  const loaded = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 })
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 64, 64)
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => event.data.size > 0 && chunks.push(event.data)
    const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()))
    recorder.start()
    await new Promise((resolve) => setTimeout(resolve, 150))
    recorder.stop()
    await stopped
    for (const track of stream.getTracks()) track.stop()

    const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))
    const video = document.createElement('video')
    video.muted = true
    try {
      return await new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', (event) => resolve(`csp:${event.effectiveDirective}`), { once: true })
        video.addEventListener('loadeddata', () => resolve('loaded'), { once: true })
        video.addEventListener('error', () => resolve('error'), { once: true })
        video.src = url
      })
    } finally {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  })
  expect(loaded).toBe('loaded')
})

test('키보드만으로 모든 기능을 쓴다', async ({ page }) => {
  test.setTimeout(120_000)
  const { keyboard } = page
  const { go, press } = byKeyboard(page)
  /** 휴대폰의 기록판에서는 메뉴 버튼을 먼저 연다. */
  const visit = async (name: string) => {
    const menu = button(page, '메뉴 열기')
    if (await menu.isVisible()) await press(menu)
    await press(page.getByRole('navigation', { name: '주 메뉴' }).filter({ visible: true }).getByRole('link', { name, exact: true }))
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  }
  const dialog = page.getByRole('dialog')

  // 첫 방문 안내
  await page.goto('/')
  await press(button(page, /시작하기$/))
  await expect(dialog).toBeHidden()

  // 입력, 페어, 되돌리기
  await press(button(page, '뱅커 페어'), 'Space')
  await press(button(page, '뱅커'))
  await press(button(page, '플레이어'), 'Space')
  await press(button(page, '타이'))
  await roundCount(page, 3)
  await press(button(page, '되돌리기'))
  await roundCount(page, 2)
  for (const key of 'pbbp') await keyboard.press(key)
  await roundCount(page, 6)

  // 問路 미리 보기, 색의 뜻
  const ask = button(page, /^다음이 뱅커면/)
  await press(ask, 'Space')
  await expect(ask).toHaveAttribute('aria-pressed', 'true')
  await keyboard.press('Space')

  // 지난 판 고치기, 삭제. 구슬판은 Tab으로 한 번에 들어가고 화살표로 판을 옮긴다.
  await go(page.locator('.bead-button[tabindex="0"]'))
  await keyboard.press('End')
  await expect(button(page, /^6판 플레이어/)).toBeFocused()
  for (let count = 0; count < 4; count += 1) await keyboard.press('ArrowUp')
  await expect(button(page, /^2판 플레이어/)).toBeFocused()
  await keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await go(dialog.getByRole('radio', { name: '플레이어', exact: true }))
  await keyboard.press('ArrowRight')
  await expect(dialog.getByRole('radio', { name: '타이', exact: true })).toBeChecked()
  await press(dialog.getByRole('button', { name: '저장', exact: true }))
  await expect(button(page, /^2판 타이/)).toBeVisible()
  await expect(button(page, /^2판 타이/)).toBeFocused()
  await keyboard.press('Enter')
  await press(dialog.getByRole('button', { name: '이 판 삭제' }))
  await roundCount(page, 5)
  await saved(page)

  // 새 슈
  await press(button(page, '새 슈'))
  await press(dialog.getByRole('button', { name: '저장하고 새 슈 시작' }))
  await roundCount(page, 0)
  await keyboard.press('b')
  await saved(page)

  // 슈 기록: 기간, 열기
  await visit('슈 기록')
  await expect(page.getByRole('listitem').getByRole('link')).toHaveCount(2)
  await go(page.getByLabel('시작일'))
  await keyboard.type('01012000')
  await expect(page.getByRole('listitem').getByRole('link')).toHaveCount(2)
  await press(page.getByRole('listitem').filter({ hasText: '5판' }).getByRole('link'))

  // 상세: 이름, 시점, 내보내기, 삭제와 되돌리기, 이어서 기록
  const name = page.getByRole('textbox', { name: '슈 이름' })
  await go(name)
  await keyboard.press('ControlOrMeta+a')
  await keyboard.type('키보드 슈')
  await press(button(page, '이름 저장'))
  await expect(page.getByRole('heading', { level: 2, name: '키보드 슈' })).toBeVisible()
  await go(page.getByRole('slider', { name: '볼 시점' }))
  await keyboard.press('Home')
  await keyboard.press('ArrowRight')
  await expect(page.locator('.road-beadPlate [data-mark]')).toHaveCount(1)
  await keyboard.press('End')
  await expect(page.locator('.road-beadPlate [data-mark]')).toHaveCount(5)
  for (const file of ['CSV', 'JSON']) {
    const download = page.waitForEvent('download')
    await press(button(page, `${file} 내보내기`))
    expect((await download).suggestedFilename()).toMatch(new RegExp(`\\.${file.toLowerCase()}$`))
  }
  await press(button(page, '삭제'))
  await expect(page.getByRole('listitem').getByRole('link')).toHaveCount(1)
  // 앞에서 새 슈를 시작한 알림이 아직 남아 있을 수 있다.
  await press(page.locator('.toast').filter({ hasText: '삭제했어요: 키보드 슈' }).getByRole('button', { name: '되돌리기' }))
  await expect(page.getByRole('listitem').getByRole('link')).toHaveCount(2)
  await press(page.getByRole('listitem').filter({ hasText: '5판' }).getByRole('link'))
  await press(button(page, '이어서 기록'))
  await expect(page.getByRole('heading', { level: 1, name: '기록판' })).toBeVisible()
  await roundCount(page, 5)
  await keyboard.press('p')
  await roundCount(page, 6)

  // 설정: 언어, 표시 문자, 스위치, 단축키 끄기
  await visit('설정')
  await go(page.getByRole('radio', { name: '한국어' }))
  await keyboard.press('ArrowDown')
  await expect(page.locator('html')).not.toHaveAttribute('lang', 'ko')
  await keyboard.press('ArrowUp')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  const shortcuts = page.getByRole('switch', { name: /단축키/ })
  await press(shortcuts, 'Space')
  await expect(shortcuts).toHaveAttribute('aria-checked', 'false')

  // 읽는 법: 예시와 라이선스 원문
  await press(page.getByRole('contentinfo').getByRole('link', { name: '읽는 법' }))
  const example = button(page, '새 열')
  await press(example, 'Space')
  await expect(example).toHaveAttribute('aria-pressed', 'true')
  await press(page.locator('summary').first())
  await expect(page.locator('details').first()).toHaveAttribute('open', '')

  // 계정: 로그인, 동기화, 삭제
  const email = newEmail()
  await visit('설정')
  await press(page.getByRole('main').getByRole('link', { name: '계정' }))
  await go(page.getByRole('textbox', { name: '이메일' }))
  await keyboard.type(email)
  await keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '6자리 코드' })).toBeFocused()
  await keyboard.type(await codeFor(email))
  await keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '내 계정' })).toBeVisible()
  await press(button(page, '지금 동기화'))
  await expect(page.getByText(/마지막 동기화/)).toBeVisible()
  await press(button(page, '계정 삭제'))
  await press(dialog.getByRole('button', { name: '계정 삭제' }))
  await expect(page.getByRole('textbox', { name: '이메일' })).toBeVisible()

  // 기기 기록 삭제
  await visit('설정')
  await press(button(page, '기기 기록 삭제'))
  await press(dialog.getByRole('button', { name: /삭제/ }))
  await visit('슈 기록')
  await expect(page.getByText('저장된 슈가 없어요')).toBeVisible()
})

test('로그인한 상태에서도 모든 화면에 접근성 위반이 없다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPT')
  await saved(page)
  await signIn(page, newEmail())
  await syncNow(page)
  for (const path of ['/', '/shoes', '/settings', '/account']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expectAccessible(page)
  }
})
