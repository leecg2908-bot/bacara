// S-01 기록판. 시나리오와 기대값은 specs/screens/scoreboard.yaml의 tests를 따른다.
// 실제 브라우저, 실제 IndexedDB, 실제 배치에서만 드러나는 것을 확인한다.
import { readFile } from 'node:fs/promises'
import { expect, test as base } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { button, expectAccessible, expectNoHorizontalOverflow, letters, nextStep, openBoard, record, roundCount, saved, storedShoes } from './helpers.ts'
import { fakeScreenShare, startRecording, tracking } from './screenShare.ts'

/** 같은 context의 모든 탭에서 페이지 오류를 모은다. */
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

type RoadName = '구슬판' | '대로' | '대안로' | '소로' | '갑충로'
const road = (page: Page, name: RoadName) => page.getByRole('region', { name, exact: true })
const marks = (page: Page, name: RoadName) => road(page, name).locator('[data-mark]')
const askRow = (page: Page, side: '뱅커' | '플레이어') => page.getByRole('button', { name: new RegExp(`^다음이 ${side}면`) })

/** 화면에 그려진 로드 5개와 問路의 내용 */
function boardPicture(page: Page) {
  return page.evaluate(() => ({
    roads: [...document.querySelectorAll('.board-roads .road')].map((section) =>
      [...section.querySelectorAll('[data-mark]')].map((mark) =>
        [
          mark.getAttribute('data-mark'),
          mark.getAttribute('transform'),
          [...mark.querySelectorAll('[data-pair]')].map((dot) => dot.getAttribute('data-pair')).join('+'),
          mark.querySelector('[data-tie]')?.getAttribute('data-tie') ?? '',
        ].join('|'),
      ),
    ),
    ask: [...document.querySelectorAll('.ask-row')].map((row) => row.getAttribute('aria-label')),
  }))
}

/** 단축키로 빠르게 넣는다. 실제 저장 경로를 그대로 거친다. */
async function typeRounds(page: Page, text: string) {
  for (const letter of text) await page.keyboard.press(letter.toLowerCase())
}

/** 연속, 타이, 꺾임이 섞인 80판 */
const EIGHTY = 'BBPBPPPBTPBBBBBBBPPBPBPBTBPPPPBBPPBBPBBBPTPPBPBBPPPBBBBPPBPBPPTBBPBPPPBBPBPTPBBB'

test('한 번 눌러 기록: 첫 칸에 뱅커와 뱅커 페어가 찍히고 새로고침해도 남는다', async ({ page }) => {
  await openBoard(page)
  const pair = button(page, '뱅커 페어')
  await pair.click()
  await expect(pair).toHaveAttribute('aria-pressed', 'true')
  await record(page, 'B')

  const expectFirstCell = async () => {
    for (const name of ['구슬판', '대로'] as const) {
      await expect(marks(page, name)).toHaveCount(1)
      await expect(marks(page, name)).toHaveAttribute('data-mark', 'banker')
      await expect(marks(page, name)).toHaveAttribute('transform', 'translate(0 0)')
      await expect(marks(page, name).locator('[data-pair="banker"]')).toBeVisible()
      await expect(marks(page, name).locator('[data-pair="player"]')).toHaveCount(0)
    }
  }
  await expectFirstCell()
  await expect(pair).toHaveAttribute('aria-pressed', 'false')
  await saved(page)
  expect((await storedShoes(page))[0]?.rounds).toMatchObject([{ winner: 'banker', bankerPair: true, playerPair: false }])

  await page.reload()
  await roundCount(page, 1)
  await saved(page)
  await expectFirstCell()
  await expectNoHorizontalOverflow(page)
})

test('問路가 실제 카지노 화면과 같고, 플레이어를 넣으면 같은 색이 같은 자리에 찍힌다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPPPBPPPPPBP')
  await roundCount(page, 12)

  await expect(askRow(page, '플레이어')).toHaveAccessibleName('다음이 플레이어면 대안로 파랑, 소로 빨강, 갑충로 파랑')
  await expect(askRow(page, '뱅커')).toHaveAccessibleName('다음이 뱅커면 대안로 빨강, 소로 파랑, 갑충로 빨강')

  // 이름만 맞고 그림의 색이 다를 수 있어 실제로 칠해진 색을 본다.
  const token = (name: '--banker' | '--player') =>
    page.evaluate((property) => {
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = `var(${property})`
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, name)
  const red = await token('--banker')
  const blue = await token('--player')
  expect(red).not.toBe(blue)
  const painted = (shape: Locator) =>
    shape.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.fill === 'none' ? style.stroke : style.fill
    })
  const rowColors = async (side: '뱅커' | '플레이어') => {
    const shapes = askRow(page, side).locator('.ask-mark > *')
    return [await painted(shapes.nth(0)), await painted(shapes.nth(1)), await painted(shapes.nth(2))]
  }
  expect(await rowColors('플레이어')).toEqual([blue, red, blue])
  expect(await rowColors('뱅커')).toEqual([red, blue, red])

  const derived = ['대안로', '소로', '갑충로'] as const
  const before = await Promise.all(derived.map((name) => marks(page, name).count()))
  await askRow(page, '플레이어').click()
  const predicted: (string | null)[] = []
  for (const name of derived) predicted.push(await road(page, name).locator('[data-preview]').getAttribute('transform'))

  await record(page, 'P')
  await roundCount(page, 13)
  for (const [index, name] of derived.entries()) {
    const color = (['blue', 'red', 'blue'] as const)[index]!
    await expect(marks(page, name)).toHaveCount(before[index]! + 1)
    const added = marks(page, name).last()
    await expect(added).toHaveAttribute('data-mark', color)
    await expect(added).toHaveAttribute('transform', predicted[index]!)
    expect(await painted(added.locator(':scope > *').first())).toBe(color === 'red' ? red : blue)
  }
})

test('지난 판 수정: 5번째 판을 바꾸면 다시 계산되고, 되돌리기 한 번이면 수정 전과 같다', async ({ page, context }) => {
  const original = 'BBPPBPBBPPPBPB'
  const edited = `${original.slice(0, 4)}P${original.slice(5)}`
  await openBoard(page)
  await record(page, original)
  await saved(page)
  const before = await boardPicture(page)
  const storedBefore = (await storedShoes(page))[0]!.rounds

  await button(page, '5판 뱅커 고치기').click()
  await nextStep(page)
  const dialog = page.getByRole('dialog', { name: '5판 고치기' })
  await dialog.getByRole('radio', { name: '플레이어', exact: true }).check()
  await dialog.getByRole('button', { name: '저장', exact: true }).click()
  await expect(dialog).toBeHidden()
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe(edited)
  const after = await boardPicture(page)
  expect(after).not.toEqual(before)

  // 고친 순서를 처음부터 넣은 화면과 같아야 모두 다시 계산한 것이다.
  const fresh = await context.browser()!.newContext({ baseURL: new URL(page.url()).origin, locale: 'ko-KR', viewport: page.viewportSize() })
  const other = await fresh.newPage()
  await openBoard(other)
  await record(other, edited)
  expect(after).toEqual(await boardPicture(other))
  await fresh.close()

  await button(page, '되돌리기').click()
  await expect.poll(() => boardPicture(page)).toEqual(before)
  await saved(page)
  expect((await storedShoes(page))[0]!.rounds).toEqual(storedBefore)
  await page.reload()
  await roundCount(page, original.length)
  expect(await boardPicture(page)).toEqual(before)
})

test('80판인 슈에서 누른 뒤 100ms 안에 모든 로드와 問路를 갱신한다', async ({ page }, info) => {
  test.slow()
  expect(EIGHTY).toHaveLength(80)
  await openBoard(page)
  await typeRounds(page, EIGHTY)
  await roundCount(page, 80)
  await saved(page)
  await page.reload()
  await roundCount(page, 80)
  await saved(page)

  const measure = async (name: '뱅커' | '플레이어') => {
    await page.evaluate(() => {
      const count = () => document.querySelectorAll('.board-roads .road-bigRoad [data-mark]').length
      const before = count()
      ;(window as unknown as { measured: Promise<{ ms: number; picture: string }> }).measured = new Promise((resolve) => {
        document.addEventListener(
          'click',
          (event) => {
            const observer = new MutationObserver(() => {
              if (count() <= before) return
              observer.disconnect()
              // 두 번째 rAF는 새 칸이 든 프레임을 그린 뒤에 실행된다.
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  const ms = performance.now() - event.timeStamp
                  const picture = JSON.stringify([
                    [...document.querySelectorAll('.board-roads [data-mark]')].map((mark) => mark.getAttribute('data-mark')! + mark.getAttribute('transform')!),
                    [...document.querySelectorAll('.ask-row')].map((row) => row.getAttribute('aria-label')),
                  ])
                  resolve({ ms, picture })
                }),
              )
            })
            observer.observe(document.querySelector('.board')!, { subtree: true, childList: true, attributes: true })
          },
          { capture: true, once: true },
        )
      })
    })
    await button(page, name).click()
    const result = await page.evaluate(() => (window as unknown as { measured: Promise<{ ms: number; picture: string }> }).measured)
    await saved(page)
    // 잰 시점 뒤에 더 바뀌는 로드가 없어야 "모든 로드와 問路"가 갱신된 것이다.
    const settled = await page.evaluate(() =>
      JSON.stringify([
        [...document.querySelectorAll('.board-roads [data-mark]')].map((mark) => mark.getAttribute('data-mark')! + mark.getAttribute('transform')!),
        [...document.querySelectorAll('.ask-row')].map((row) => row.getAttribute('aria-label')),
      ]),
    )
    expect(result.picture).toBe(settled)
    return result.ms
  }
  const samples = async () => {
    const times: number[] = []
    for (let index = 0; index < 10; index++) times.push(await measure(index % 3 ? '뱅커' : '플레이어'))
    const sorted = times.toSorted((a, b) => a - b)
    return { median: (sorted[4]! + sorted[5]!) / 2, max: sorted.at(-1)! }
  }
  const describe = ({ median, max }: { median: number; max: number }) => `중앙값 ${median.toFixed(1)}ms, 최댓값 ${max.toFixed(1)}ms`

  const normal = await samples()
  console.log(`[${info.project.name}] 80판부터 10회: ${describe(normal)}`)
  expect(normal.max).toBeLessThan(100)

  // 새 칸은 좌우로 넘친 대로에서도 보이는 자리에 있어야 한다.
  const cell = (await marks(page, '대로').last().boundingBox())!
  const view = (await road(page, '대로').locator('[data-scroller]').boundingBox())!
  expect(cell.x).toBeGreaterThanOrEqual(view.x - 0.5)
  expect(cell.x + cell.width).toBeLessThanOrEqual(view.x + view.width + 0.5)
  await expectNoHorizontalOverflow(page)

  // 참고값: 느린 기기를 흉내 낸 4배 CPU 제한. 판정에는 쓰지 않는다.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  console.log(`[${info.project.name}] CPU 4배 제한, 90판부터 10회(참고): ${describe(await samples())}`)
})

/** 다른 판의 테두리와 바로 바깥의 실제로 그려진 색 대비 */
async function outlineContrast(strip: Locator) {
  const x = await strip.evaluate((element) => element.querySelector('[data-differs]')!.getBoundingClientRect().left - element.getBoundingClientRect().left)
  const picture = (await strip.screenshot({ scale: 'css' })).toString('base64')
  return strip.page().evaluate(
    async ([data, left]) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d')!
      context.drawImage(image, 0, 0)
      const luminance = (at: number) => {
        const [r = 0, g = 0, b = 0] = [...context.getImageData(at, Math.floor(image.height / 2), 1, 1).data].map((value) => {
          const part = value / 255
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const [low = 0, high = 0] = [luminance(Math.round(left) + 1), luminance(Math.round(left) - 1)].sort((a, b) => a - b)
      return (high + 0.05) / (low + 0.05)
    },
    [picture, x] as const,
  )
}

test('화면과 기록이 다르면 멈춤: 3번째 판만 강조하고, 화면대로 고치면 이어서 기록하며 되돌릴 수 있다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTB')
  await screen.show('BPBTB')

  // 한두 장만 다르게 읽힌 것일 수 있어 5초쯤 계속 다를 때 멈춘다.
  const bar = page.getByRole('region', { name: '자동 인식' })
  await expect(bar).toContainText('확인이 필요해요', { timeout: 15_000 })
  await expect(page.getByText('자동 기록 중', { exact: true })).toHaveCount(0)
  await roundCount(page, 5)
  expect(letters((await storedShoes(page))[0])).toBe('BPPTB')
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page)

  await bar.getByRole('button', { name: '확인하기' }).click()
  const panel = page.getByRole('dialog', { name: '확인이 필요해요' })
  await expect(panel.getByRole('listitem')).toHaveText(['3판: 화면 뱅커, 내 기록 플레이어'])
  // 화면과 내 기록 두 줄에서 3번째 판에만 테두리가 있다.
  await expect(panel.locator('[data-differs]')).toHaveCount(2)
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page)

  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
  expect(await outlineContrast(panel.locator('.bead-strip').first()), '고대비의 테두리 대비').toBeGreaterThanOrEqual(3)
  await page.emulateMedia({ forcedColors: 'none' })

  await panel.getByRole('button', { name: '화면대로 고치기' }).click()
  await expect(panel).toBeHidden()
  await tracking(page)
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPBTB')
  await screen.show('BPBTBP')
  await roundCount(page, 6)
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPBTBP')

  // 이어서 기록한 판, 고친 판의 차례로 되돌아간다. 알림에도 되돌리기가 있어 기록판의 버튼을 고른다.
  const undo = page.locator('#content').getByRole('button', { name: '되돌리기', exact: true })
  await undo.click()
  await undo.click()
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPPTB')
})

test('확인 요청에서 순서를 두 번 눌러도 목록이 제자리에 있어 처음 누른 순서로 고친다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTBPPB')
  await screen.show('BPTTBTPPB')
  await page.getByRole('region', { name: '자동 인식' }).getByRole('button', { name: '확인하기' }).click({ timeout: 15_000 })
  const panel = page.getByRole('dialog', { name: '확인이 필요해요' })
  const [first, second] = [panel.getByRole('radio', { name: '순서 1' }), panel.getByRole('radio', { name: '순서 2' })]
  await expect(second).not.toBeChecked()
  await nextStep(page)
  const { x, y } = (await first.boundingBox())!
  await page.mouse.click(x, y)
  await expect(panel.getByRole('listitem').first()).toBeAttached()
  expect((await first.boundingBox())!.y).toBeCloseTo(y, 0)
  await page.mouse.click(x, y)
  await expect(first).toBeChecked()
  await panel.getByRole('button', { name: '화면대로 고치기' }).click()
  await expect(panel).toBeHidden()
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPTTBTPPB')
})

test('아래로 내려 보던 중에 멈춰도 확인하기가 보이고, 낮은 창에서는 로드를 가리지 않는다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTB')
  await page.setViewportSize({ width: 960, height: 540 })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await screen.show('BPBTB')
  const review = page.getByRole('region', { name: '자동 인식' }).getByRole('button', { name: '확인하기' })
  await expect(review).toBeAttached({ timeout: 15_000 })
  await expect(review).toBeInViewport({ ratio: 1 })

  // 아래에서 Shift+Tab으로 올라올 때 초점이 붙은 상태 줄 뒤로 숨지 않는다. focus()는 가운데로 옮겨 주어 이 문제를 감춘다.
  await button(page, '새 슈').focus()
  const passed: string[] = []
  const covered: string[] = []
  for (let count = 0; count < 40; count += 1) {
    await page.keyboard.press('Shift+Tab')
    const seen = await page.evaluate(() => {
      const [focused, bar] = [document.activeElement!, document.querySelector('.capture-bar')!]
      if (bar.contains(focused)) return null
      return { name: focused.getAttribute('aria-label') ?? focused.textContent, isCovered: focused.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1 }
    })
    if (!seen) break
    passed.push(seen.name)
    if (seen.isCovered) covered.push(seen.name)
  }
  expect(passed.length).toBeGreaterThan(5)
  expect(covered, '상태 줄 뒤로 숨은 초점').toEqual([])

  await page.setViewportSize({ width: 320, height: 340 })
  const isShown = await road(page, '대로').evaluate((element) => {
    element.scrollIntoView({ block: 'start' })
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.top + 3))
  })
  expect(isShown, '상태 줄에 덮이지 않은 대로').toBe(true)
})

test('다른 화면에 있어도 자동 기록이 멈추면 알리고, 확인 요청을 바로 연다', async ({ page }) => {
  test.slow()
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPPTB')
  await page.getByRole('link', { name: '설정', exact: true }).filter({ visible: true }).or(button(page, '메뉴 열기')).first().click()
  if (await button(page, '메뉴 닫기').isVisible()) await page.getByRole('link', { name: '설정', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await screen.show('BPBTB')
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('확인이 필요해요', { timeout: 15_000 })
  await expect(alert.getByRole('link', { name: '확인하기' }), '아래로 내려 보던 중에도 보임').toBeInViewport({ ratio: 1 })
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page)
  await alert.getByRole('link', { name: '확인하기' }).click()
  await expect(page.getByRole('dialog', { name: '확인이 필요해요' })).toBeVisible()
})

test('자동 기록 중에도 직접 입력할 수 있고, 화면에 같은 판이 나오면 두 번 적지 않는다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPP')
  await record(page, 'B')
  await roundCount(page, 4)
  await screen.show('BPPB')
  await screen.show('BPPBP')
  await roundCount(page, 5)
  await tracking(page)
  await saved(page)
  expect(letters((await storedShoes(page))[0])).toBe('BPPBP')
})

test('확률 실험은 켜지 않고 만든 앱의 기록판에 나오지 않는다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPB')
  await saved(page)
  // 늦게 불러오는 화면이면 다 받은 뒤에 나타난다.
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('heading', { name: /확률/ })).toHaveCount(0)
  await expect(page.locator('input[type=file]')).toHaveCount(0)
})

test.describe('저장 실패를 숨기지 않음', () => {
  type Quota = Window & { quotaFull?: boolean }
  const setQuota = (page: Page, full: boolean) => page.evaluate((value) => void ((window as Quota).quotaFull = value), full)

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const prototype = IDBObjectStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
      for (const name of ['put', 'add', 'delete', 'clear']) {
        const original = prototype[name]!
        prototype[name] = function (this: IDBObjectStore, ...args: unknown[]) {
          if ((window as Quota).quotaFull) throw new DOMException('quota', 'QuotaExceededError')
          return original.apply(this, args)
        }
      }
    })
  })

  test('기록은 남고 "저장됨"은 없으며, 다시 시도와 JSON 내보내기가 동작한다', async ({ page }) => {
    await openBoard(page)
    await record(page, 'BP')
    await saved(page)
    await setQuota(page, true)
    await record(page, 'B')

    const alert = page.getByRole('alert')
    const expectFailed = async () => {
      await expect(alert).toContainText('기록을 저장하지 못했어요')
      await roundCount(page, 3)
      await expect(marks(page, '구슬판')).toHaveCount(3)
      await expect(page.getByText('저장됨', { exact: true })).toHaveCount(0)
      await expect(page.getByText('저장 안 됨', { exact: true })).toBeVisible()
      await expect(alert.getByRole('button', { name: '다시 시도' })).toBeVisible()
      await expect(alert.getByRole('button', { name: 'JSON 내보내기' })).toBeVisible()
    }
    await expectFailed()
    expect(letters((await storedShoes(page))[0])).toBe('BP')
    await expectNoHorizontalOverflow(page)

    // 여전히 실패하면 다시 시도해도 "저장됨"이 되지 않는다.
    await alert.getByRole('button', { name: '다시 시도' }).click()
    await expectFailed()

    const download = page.waitForEvent('download')
    await alert.getByRole('button', { name: 'JSON 내보내기' }).click()
    const file = JSON.parse(await readFile(await (await download).path(), 'utf8')) as { shoes: { rounds: { rounds: { w: string }[] } }[] }
    expect(file.shoes[0]!.rounds.rounds.map((round) => round.w)).toEqual(['B', 'P', 'B'])

    await setQuota(page, false)
    await alert.getByRole('button', { name: '다시 시도' }).click()
    await saved(page)
    await expect(alert).toBeHidden()
    expect(letters((await storedShoes(page))[0])).toBe('BPB')
    await page.reload()
    await roundCount(page, 3)
  })

  test('저장 실패 알림이 있는 화면: axe 위반 0건', async ({ page }) => {
    await openBoard(page)
    await setQuota(page, true)
    await record(page, 'B')
    await expect(page.getByRole('alert')).toBeVisible()
    await expectAccessible(page)
  })

  test('확인 요청에서 저장하지 못하면 누른 버튼에서 바로 다시 누를 수 있다', async ({ page }) => {
    test.slow()
    const screen = await fakeScreenShare(page)
    await openBoard(page)
    await startRecording(page, screen, 'BPPTB')
    await screen.show('BPBTB')
    await expect(button(page, '확인하기')).toBeVisible({ timeout: 15_000 })
    // 저장하지 못한 판이 남아 있으면 새 슈로 바꾸지 않는다.
    await setQuota(page, true)
    await record(page, 'B')
    await button(page, '확인하기').click()
    const panel = page.getByRole('dialog', { name: '확인이 필요해요' })
    const newShoe = panel.getByRole('button', { name: '새 슈 시작' })
    await expect(panel).toBeVisible()
    await newShoe.focus()
    await expect(newShoe).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('저장하지 못해서')
    await expect(newShoe).toBeFocused()
  })

  test('첫 판부터 저장할 수 없어도 화면에 남고, 공간이 생기면 저장한다', async ({ page }) => {
    await openBoard(page)
    await setQuota(page, true)
    await record(page, 'PT')
    await roundCount(page, 2)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByText('저장됨', { exact: true })).toHaveCount(0)
    expect(await storedShoes(page)).toEqual([])

    await setQuota(page, false)
    await page.getByRole('button', { name: '다시 시도' }).click()
    await saved(page)
    expect(letters((await storedShoes(page))[0])).toBe('PT')
  })
})

test.describe('360×740 첫 화면', () => {
  test.skip(({ viewport }) => viewport?.width !== 360, '휴대폰 폭에서만 확인한다')

  const LOCALES = [
    { locale: 'ko', radio: '한국어', accept: /시작하기$/ },
    { locale: 'en', radio: 'English', accept: /Start$/ },
    { locale: 'zh-Hans', radio: '简体中文', accept: /开始使用$/ },
  ]
  for (const { locale, radio, accept } of LOCALES) {
    test(`로드 5개와 問路 두 줄이 입력 패널에 가려지지 않는다 (${locale})`, async ({ page }) => {
      expect(page.viewportSize()).toEqual({ width: 360, height: 740 })
      await page.goto('/')
      await page.getByRole('radio', { name: radio }).check()
      await page.getByRole('button', { name: accept }).click()
      await expect(page.getByRole('dialog')).toBeHidden()

      const expectAllVisible = async () => {
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        const panel = (await page.locator('.input-panel').boundingBox())!
        expect(panel.y + panel.height).toBeLessThanOrEqual(740.5)
        const targets = [...(await page.locator('.board-roads .road [data-scroller]').all()), ...(await page.locator('.ask-row').all())]
        expect(targets).toHaveLength(7)
        for (const [index, target] of targets.entries()) {
          const box = (await target.boundingBox())!
          expect(box.height, `${index}번 높이`).toBeGreaterThan(0)
          expect(box.y, `${index}번 위`).toBeGreaterThanOrEqual(0)
          expect(box.y + box.height, `${index}번 아래 (패널 위 ${panel.y})`).toBeLessThanOrEqual(panel.y + 0.5)
          expect(box.x).toBeGreaterThanOrEqual(0)
          expect(box.x + box.width).toBeLessThanOrEqual(360.5)
          // 다른 요소가 덮고 있지 않은지 아랫부분을 눌러 본다.
          const uncovered = await target.evaluate((element) => {
            const rect = element.getBoundingClientRect()
            return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 3))
          })
          expect(uncovered, `${index}번이 덮임`).toBe(true)
        }
        await expectNoHorizontalOverflow(page)
      }
      await expectAllVisible()
      await typeRounds(page, EIGHTY.slice(0, 40))
      await expect(page.locator('.board-roads .road-beadPlate [data-mark]')).toHaveCount(40)
      await expectAllVisible()
    })
  }
})

test('탭 두 개: 기록 권한이 넘어가고 두 탭에서 넣은 판이 모두 남는다', async ({ page: first, context }) => {
  const banner = (page: Page) => page.getByText('다른 탭에서 기록하고 있어요')
  const expectReadOnly = async (page: Page) => {
    await expect(banner(page)).toBeVisible()
    for (const name of ['뱅커', '플레이어', '타이', '뱅커 페어', '플레이어 페어', '되돌리기', '새 슈']) await expect(button(page, name)).toBeDisabled()
    await expect(page.getByText('저장됨', { exact: true })).toHaveCount(0)
  }

  await openBoard(first)
  await record(first, 'BP')
  await saved(first)
  const second = await context.newPage()
  await second.goto('/')
  await roundCount(second, 2)
  await expectReadOnly(second)
  await second.keyboard.press('b')
  await record(first, 'B')
  await roundCount(second, 3)

  await button(second, '여기서 기록하기').click()
  await expectReadOnly(first)
  await expect(banner(second)).toBeHidden()
  await record(second, 'PT')
  await saved(second)
  await roundCount(first, 5)
  await first.keyboard.press('b')

  await button(first, '여기서 기록하기').click()
  await expectReadOnly(second)
  await record(first, 'B')
  await saved(first)
  await roundCount(second, 6)

  await first.reload()
  await second.reload()
  await roundCount(first, 6)
  await roundCount(second, 6)
  const shoes = await storedShoes(first)
  expect(shoes).toHaveLength(1)
  expect(letters(shoes[0])).toBe('BPBPTB')
})

const EDIT = '3판 플레이어 고치기'

async function boardWithRounds(page: Page) {
  await openBoard(page)
  await record(page, 'BPPTBBPBPPBB')
  await saved(page)
}

test('대화상자 first_visit, edit_round, new_shoe를 열고 닫는다', async ({ page }) => {
  await page.goto('/')
  const welcome = page.getByRole('dialog', { name: '시작하기 전에' })
  await expect(welcome).toBeVisible()
  await expectNoHorizontalOverflow(page)
  // 확인하기 전에는 Escape를 두 번 눌러도 닫히지 않는다.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('b')
  await expect(welcome).toBeVisible()
  await welcome.getByRole('button', { name: /시작하기$/ }).click()
  await expect(welcome).toBeHidden()
  await roundCount(page, 0)

  await record(page, 'BPPTBBPBPPBB')
  await saved(page)
  await expectNoHorizontalOverflow(page)

  const bead = button(page, EDIT)
  const edit = page.getByRole('dialog', { name: '3판 고치기' })
  await bead.click()
  await expect(edit).toBeVisible()
  await expectNoHorizontalOverflow(page)
  // 대화상자가 열려 있으면 단축키가 동작하지 않는다.
  await page.keyboard.press('b')
  await page.keyboard.press('Escape')
  await expect(edit).toBeHidden()
  for (const name of ['취소', '닫기']) {
    await bead.click()
    await edit.getByRole('button', { name, exact: true }).click()
    await expect(edit).toBeHidden()
  }
  await roundCount(page, 12)

  const newShoe = page.getByRole('dialog', { name: '새 슈를 시작할까요?' })
  await button(page, '새 슈').click()
  await expect(newShoe).toBeVisible()
  await newShoe.getByRole('button', { name: '취소', exact: true }).click()
  await expect(newShoe).toBeHidden()
  await roundCount(page, 12)
  await button(page, '새 슈').click()
  await newShoe.getByRole('button', { name: '저장하고 새 슈 시작' }).click()
  await roundCount(page, 0)
  await page.locator('.toast').getByRole('button', { name: '되돌리기' }).click()
  await roundCount(page, 12)
})

test('가로로 든 휴대폰에서도 판 고치기의 항목이 한 번 눌러 골라지고, 목록이 튀지 않는다', async ({ page }) => {
  await boardWithRounds(page)
  await page.setViewportSize({ width: 740, height: 360 })
  await button(page, EDIT).click()
  const edit = page.getByRole('dialog', { name: '3판 고치기' })
  const scrolled = () => edit.evaluate((dialog) => dialog.scrollTop)
  for (const name of ['타이', '뱅커 페어']) {
    await nextStep(page)
    const label = edit.locator('label').filter({ has: page.getByText(name, { exact: true }) })
    await label.scrollIntoViewIfNeeded()
    const [top, box] = [await scrolled(), (await label.boundingBox())!]
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(label.locator('input'), name).toBeChecked()
    expect((await scrolled()) - top, name).toBeLessThanOrEqual(20)
  }
})

for (const [dialog, trigger] of [['edit_round', EDIT], ['new_shoe', '새 슈']] as const) {
  test(`${dialog}를 Escape로 닫으면 초점이 연 버튼으로 돌아간다`, async ({ page }) => {
    await boardWithRounds(page)
    await button(page, trigger).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, trigger)).toBeFocused()
  })
}

test('알림이 입력 버튼과 아래 탭을 덮지 않는다', async ({ page }) => {
  const covered = (selector: string) =>
    page.evaluate((buttons) => {
      const toast = document.querySelector('.toast')?.getBoundingClientRect()
      if (!toast) throw new Error('알림이 없습니다.')
      return [...document.querySelectorAll(buttons)]
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return box.top < toast.bottom && toast.top < box.bottom && box.left < toast.right && toast.left < box.right
        })
        .map((element) => element.textContent)
    }, selector)

  await openBoard(page)
  await record(page, 'B')
  await button(page, '새 슈').click()
  await button(page, '저장하고 새 슈 시작').click()
  await expect(page.locator('.toast')).toBeVisible()
  expect(await covered('.input-panel button')).toEqual([])

  // 다른 화면으로 가도 알림은 남는다. 휴대폰에서는 아래에 탭이 있다. 바닥글은 알림에 잠깐 가려지므로 키보드로 연다.
  await page.getByRole('link', { name: '읽는 법' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: '안내와 약관' })).toBeVisible()
  expect(await covered('.nav-bottom a')).toEqual([])
})

test('맨 아래까지 내려도 입력 버튼은 제자리에 있고 바닥글을 가리지 않는다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPP')
  const [panel, footer] = [page.locator('.input-panel'), page.locator('.shell-footer')]
  const box = async (locator: Locator) => (await locator.boundingBox()) ?? { y: 0, height: 0 }
  // 320px은 PC에서 400%로 확대한 폭이기도 하다. 페어 버튼이 두 줄이 되어 패널이 높아진다.
  for (const width of [320, 360, 768]) {
    await page.setViewportSize({ width, height: 740 })
    await page.evaluate(() => window.scrollTo(0, 0))
    const before = await box(panel)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const after = await box(panel)
    expect(after.y, `${width}px`).toBe(before.y)
    const end = await box(footer)
    expect(end.y + end.height, `${width}px`).toBeLessThanOrEqual(after.y)
  }
})

test('400%로 확대한 낮은 창에서는 입력 패널이 로드를 덮지 않고, 가로로 든 휴대폰에서는 아래에 고정한다', async ({ page }) => {
  await openBoard(page)
  await record(page, 'BPP')
  await page.setViewportSize({ width: 320, height: 256 })
  const bigRoad = road(page, '대로')
  await bigRoad.evaluate((element) => element.scrollIntoView({ block: 'end' }))
  expect(
    await bigRoad.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 3))
    }),
  ).toBe(true)

  await page.setViewportSize({ width: 802, height: 293 })
  await expect(page.locator('.input-panel')).toHaveCSS('position', 'fixed')
})

test('초점을 입력 버튼으로 옮겨도 화면이 튀지 않는다', async ({ page }) => {
  await openBoard(page)
  await typeRounds(page, 'BPPTB')
  await roundCount(page, 5)
  for (const name of ['뱅커 페어', '되돌리기', '플레이어', '뱅커']) {
    await button(page, name).focus()
    expect(await page.evaluate(() => window.scrollY), name).toBe(0)
  }
})

test('axe 위반 0건: 첫 방문 안내', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
})

test('axe 위반 0건: 빈 기록판', async ({ page }) => {
  await openBoard(page)
  await expectAccessible(page)
})

test('axe 위반 0건: 판이 있는 기록판', async ({ page }) => {
  await boardWithRounds(page)
  await expectAccessible(page)
})

test('axe 위반 0건: 판 수정 대화상자', async ({ page }) => {
  await boardWithRounds(page)
  await button(page, EDIT).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
})

test('axe 위반 0건: 새 슈 확인 대화상자', async ({ page }) => {
  await boardWithRounds(page)
  await button(page, '새 슈').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
})
