// S-03 슈 기록. 시나리오와 기대값은 specs/screens/shoe-list.yaml의 tests를 따른다.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { expectAccessible, openBoard, record, roundCount, saved } from './helpers.ts'
import { newEmail, openDevice, signIn, syncNow, useServer } from './server.ts'

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
})
test.afterEach(() => expect(errors).toEqual([]))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WINNERS = { B: 'banker', P: 'player', T: 'tie' } as const

/** 기기 시간대의 2026년 12월 날짜. 브라우저도 같은 시간대를 쓴다. */
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()

function shoe(n: number, title: string, text: string, startedAt: number, status: 'active' | 'closed' = 'closed') {
  const rounds = [...text].map((letter, index) => ({
    id: `r${n}-${index + 1}`,
    winner: WINNERS[letter as keyof typeof WINNERS],
    playerPair: index === 1,
    bankerPair: index === 0,
    source: 'manual',
    recordedAt: startedAt + index * 1000,
  }))
  return { id: id(n), title, status, rounds, startedAt, updatedAt: startedAt, revision: 0, schemaVersion: 1 }
}

const three = () => [shoe(1, '첫째', 'BPPTB', at(20, 23, 59)), shoe(2, '둘째', 'BB', at(21, 0, 0)), shoe(3, '셋째', 'PBT', at(22), 'active')]

/** 앱이 만든 IndexedDB에 직접 넣는다. */
async function seed(page: Page, shoes: object[], settings: Record<string, unknown> = {}) {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.evaluate(
    async ({ shoes, settings }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('baccarat-scoreboard')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const tx = db.transaction(['shoes', 'settings'], 'readwrite')
      for (const value of shoes) tx.objectStore('shoes').put(value)
      for (const [key, value] of Object.entries(settings)) tx.objectStore('settings').put({ key, value })
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      db.close()
    },
    { shoes, settings: { onboardingAcceptedAt: 1, ...settings } },
  )
}

interface StoredShoe {
  id: string
  status: string
  rounds: { id: string; winner: string }[]
  deletedAt?: number
}

const stored = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('baccarat-scoreboard')
      request.onsuccess = () => resolve(request.result)
    })
    const request = db.transaction('shoes').objectStore('shoes').getAll()
    const all = await new Promise<unknown[]>((resolve) => (request.onsuccess = () => resolve(request.result)))
    db.close()
    return all
  }) as Promise<StoredShoe[]>

const list = (page: Page, name = '저장된 슈') => page.getByRole('list', { name })
const rows = (page: Page) => list(page).getByRole('listitem')
const names = (page: Page) => rows(page).getByRole('link')

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

test('지난 슈 찾기: 하루만 고르면 그날 시작한 슈만 보이고 새로고침해도 필터가 남는다', async ({ page }) => {
  await seed(page, three())
  await page.goto('/shoes')
  await expect(names(page)).toHaveText(['셋째', '둘째', '첫째'])

  // 첫째는 20일 23:59, 둘째는 21일 00:00에 시작했다.
  await page.getByLabel('시작일').fill('2026-12-20')
  await page.getByLabel('종료일').fill('2026-12-20')
  await expect(names(page)).toHaveText(['첫째'])
  await expect(page).toHaveURL(/\/shoes\?from=2026-12-20&to=2026-12-20$/)

  await page.reload()
  await expect(names(page)).toHaveText(['첫째'])
  await expect(page.getByLabel('시작일')).toHaveValue('2026-12-20')
  await expect(page.getByLabel('종료일')).toHaveValue('2026-12-20')

  // 날짜를 바꾸는 것은 방문 기록을 쌓지 않는다.
  await page.getByLabel('종료일').fill('2026-12-21')
  await page.getByLabel('시작일').fill('2026-12-21')
  await expect(names(page)).toHaveText(['둘째'])
  await page.getByRole('button', { name: '필터 해제' }).click()
  await expect(names(page)).toHaveText(['셋째', '둘째', '첫째'])
  await expect(page).toHaveURL(/\/shoes$/)
})

test('기간에 맞는 슈가 없으면 알린다', async ({ page }) => {
  await seed(page, three())
  await page.goto('/shoes?from=2026-01-01&to=2026-01-02')
  await expect(page.getByText('이 기간에 시작한 슈가 없어요')).toBeVisible()
  await expectAccessible(page)
})

test('삭제와 되돌리기: 바로 사라지고 되돌리면 판 기록까지 그대로 복원된다', async ({ page }) => {
  await seed(page, three())
  await page.goto('/shoes')
  await expect(names(page)).toHaveText(['셋째', '둘째', '첫째'])
  const before = JSON.stringify(await stored(page))

  await page.getByRole('button', { name: '둘째 삭제' }).click()
  await expect(names(page)).toHaveText(['셋째', '첫째'])
  await expectAccessible(page)
  await noOverflow(page)

  await page.getByRole('button', { name: '되돌리기' }).click()
  await expect(names(page)).toHaveText(['셋째', '둘째', '첫째'])
  await expect.poll(async () => JSON.stringify(await stored(page))).toBe(before)
  await page.reload()
  await expect(names(page)).toHaveText(['셋째', '둘째', '첫째'])
})

test('삭제 알림이 끝나면(8초) 기기에서 실제로 지워지고 새로고침해도 없다', async ({ page }) => {
  const start = new Date(2026, 11, 23, 9)
  await page.clock.install({ time: start })
  await seed(page, three())
  await page.goto('/shoes')
  await expect(names(page)).toHaveCount(3)
  await page.clock.pauseAt(new Date(start.getTime() + 60_000))

  await page.getByRole('button', { name: '둘째 삭제' }).click()
  // 알림 위에 포인터가 있으면 시간이 멈춘다.
  await page.mouse.move(0, 0)
  await expect(names(page)).toHaveCount(2)
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeVisible()

  await page.clock.runFor(7900)
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeVisible()
  expect((await stored(page)).find((item) => item.id === id(2))?.deletedAt).toBeDefined()

  await page.clock.runFor(200)
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeHidden()
  await expect.poll(async () => (await stored(page)).map((item) => item.id).sort()).toEqual([id(1), id(3)])

  // 멈춘 시계에서는 다시 연 화면의 지연 로딩이 끝나지 않는다.
  await page.clock.resume()
  await page.reload()
  await expect(names(page)).toHaveText(['셋째', '첫째'])
})

test('알림이 떠 있을 때 새로고침하면 목록에 다시 나오지 않고, 시간이 지난 뒤 열면 지워진다', async ({ page }) => {
  const start = new Date(2026, 11, 23, 9)
  await page.clock.install({ time: start })
  await seed(page, three())
  await page.goto('/shoes')
  await page.getByRole('button', { name: '둘째 삭제' }).click()
  await expect(names(page)).toHaveCount(2)
  // 화면에서는 먼저 빼고, 숨긴 것을 저장한 뒤에 알림을 띄운다.
  await expect(page.locator('.toast')).toBeVisible()
  await page.reload()
  await expect(names(page)).toHaveText(['셋째', '첫째'])

  await page.clock.fastForward(20_000)
  await page.reload()
  await expect(names(page)).toHaveText(['셋째', '첫째'])
  await expect.poll(async () => (await stored(page)).length).toBe(2)
})

for (const outcome of ['지워진 뒤에도', '되돌린 뒤에도'] as const) {
  test(`기록 중인 슈를 지우고 기록판에서 새로 입력하면, ${outcome} 기록이 안전하다`, async ({ page }) => {
    const start = new Date(2026, 11, 23, 9)
    await page.clock.install({ time: start })
    await seed(page, three())
    await page.goto('/shoes')
    await expect(names(page)).toHaveCount(3)
    // 입력하는 동안 알림이 끝나지 않게 시계를 멈춘다.
    await page.clock.pauseAt(new Date(start.getTime() + 60_000))
    await page.getByRole('button', { name: '셋째 삭제' }).click()
    await expect(names(page)).toHaveText(['둘째', '첫째'])

    // 화면만 옮긴다. 알림은 남아 있다.
    await page.getByRole('link', { name: '기록판' }).filter({ visible: true }).click()
    await roundCount(page, 0)
    // 휴대폰에서는 메뉴와 입력 버튼의 자리가 같다. 시계가 멈춰 있으면 두 번 누른 것으로 보고 막는다.
    await page.clock.runFor(600)
    await record(page, 'P')
    await saved(page)
    await roundCount(page, 1)

    const undone = outcome === '되돌린 뒤에도'
    if (undone) await page.locator('.toast').getByRole('button', { name: '되돌리기' }).click()
    else {
      await page.mouse.move(0, 0)
      await page.clock.runFor(10_000)
    }

    await expect.poll(async () => (await stored(page)).filter((item) => item.deletedAt === undefined).length).toBe(undone ? 4 : 3)
    await expect.poll(async () => (await stored(page)).length).toBe(undone ? 4 : 3)
    const all = await stored(page)
    const active = all.filter((item) => item.status === 'active' && item.deletedAt === undefined)
    expect(active).toHaveLength(1)
    expect(active[0]!.rounds.map((round) => round.winner)).toEqual(['player'])
    const deleted = all.find((item) => item.id === id(3))
    if (undone) {
      expect(deleted).toMatchObject({ status: 'closed' })
      expect(deleted!.rounds.map((round) => round.id)).toEqual(['r3-1', 'r3-2', 'r3-3'])
    } else {
      expect(deleted).toBeUndefined()
    }
    await roundCount(page, 1)
    await page.clock.resume()
    await page.reload()
    await roundCount(page, 1)
  })
}

test('기록 없음: 안내와 기록 시작 버튼을 보여 준다', async ({ page }) => {
  await seed(page, [])
  await page.goto('/shoes')
  await expect(page.getByText('저장된 슈가 없어요')).toBeVisible()
  await expectAccessible(page)
  await noOverflow(page)
  await page.getByRole('link', { name: '기록 시작' }).click()
  await expect(page).toHaveURL(/\/$/)
  await roundCount(page, 0)
})

test('슈 300개: 보이는 줄만 그리고 끝까지 스크롤하면 마지막 슈가 보인다', async ({ page }) => {
  const many = Array.from({ length: 300 }, (_, index) => shoe(index + 1, `슈 ${index + 1}`, 'BPBPBBPPTB', at(22) - index * 3_600_000))
  await seed(page, many)
  await page.goto('/shoes')
  await expect(names(page).first()).toHaveText('슈 1')
  await expect(rows(page).first()).toHaveAttribute('aria-setsize', '300')
  expect(await rows(page).count()).toBeLessThan(20)

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const last = list(page).getByRole('link', { name: '슈 300', exact: true })
  await expect(last).toBeInViewport()
  expect(await rows(page).count()).toBeLessThan(20)
  await noOverflow(page)

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2))
  await expect(list(page).getByRole('link', { name: '슈 150', exact: true })).toBeAttached()
  expect(await rows(page).count()).toBeLessThan(20)
})

/** 휴대폰 폭에서 충돌 사본이 하나(46번째)뿐인 목록을 열고, 45번째 줄이 맨 위에 걸치게 내린다. */
async function openAtRow45(page: Page) {
  await page.setViewportSize({ width: 360, height: 740 })
  const many = Array.from({ length: 60 }, (_, index) => shoe(index + 1, `슈 ${index + 1}`, 'BPBPBBPPTB', at(22) - index * 3_600_000))
  await seed(page, many.map((item) => (item.id === id(46) ? { ...item, conflictOf: id(1) } : item)))
  await page.goto('/shoes')
  await rows(page).first().evaluate((row: HTMLElement) => window.scrollTo(0, 44 * row.offsetHeight))
  const row = rows(page).filter({ has: page.getByRole('link', { name: '슈 45', exact: true }) })
  await row.evaluate((element) => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 20))
  await expect.poll(() => topRow(page)).toMatchObject({ name: '슈 45' })
  return topRow(page)
}

/** 화면 맨 위에 걸친 줄 */
const topRow = (page: Page) =>
  page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>('.shoe-row')].find((item) => item.getBoundingClientRect().bottom > 60)
    return row && { name: row.querySelector('a')!.textContent, height: row.offsetHeight }
  })

test('하나뿐인 충돌 사본을 지워 줄 높이가 줄어도 보던 줄이 그 자리에 있고 초점이 보인다', async ({ page }) => {
  const before = await openAtRow45(page)
  await page.getByRole('button', { name: '슈 46 삭제' }).click()
  await expect.poll(async () => (await topRow(page))?.height).toBeLessThan(before!.height)
  await expect.poll(async () => (await topRow(page))?.name).toBe('슈 45')
  const next = page.getByRole('link', { name: '슈 47', exact: true })
  await expect(next).toBeFocused()
  await expect(next).toBeInViewport()
})

test('휴대폰을 돌려 줄 높이가 바뀌어도 보던 줄이 그 자리에 있다', async ({ page }) => {
  const before = await openAtRow45(page)
  await page.setViewportSize({ width: 740, height: 360 })
  await expect.poll(async () => (await topRow(page))?.height).toBeLessThan(before!.height)
  await expect.poll(async () => (await topRow(page))?.name).toBe('슈 45')
})

for (const [locale, title, listName] of [['ko', '슈 기록', '저장된 슈'], ['en', 'Shoes', 'Saved shoes'], ['zh-Hans', '靴记录', '已保存的靴']] as const) {
  test(`목록 접근성과 폭 (${locale})`, async ({ page }) => {
    const long = shoe(4, 'W'.repeat(60), 'BPTBPTBPTBPBPBPBPPPPPPPPPBBBBBBBBB', at(23))
    await seed(page, [...three(), { ...long, conflictOf: id(1) }], { locale })
    await page.goto('/shoes')
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(list(page, listName).getByRole('listitem')).toHaveCount(4)
    await expectAccessible(page)
    await noOverflow(page)
  })
}

test.describe('동기화', () => {
  useServer()
  // 연결이 끊긴 동안의 요청과 409 응답은 브라우저가 콘솔에 남긴다. 앱의 오류는 그대로 잡는다.
  test.afterEach(() => void (errors = errors.filter((text) => !text.startsWith('Failed to load resource'))))

  test('충돌한 슈: 두 기기에서 고친 판이 모두 남고 사본에 표시가 붙는다', async ({ page: phone, browser }) => {
    test.slow()
    const email = newEmail()
    await openBoard(phone)
    await record(phone, 'BP')
    await saved(phone)
    await signIn(phone, email)
    await syncNow(phone)

    const pc = await openDevice(browser)
    await signIn(pc, email)
    await syncNow(pc)
    await pc.goto('/shoes')
    await pc.getByRole('list', { name: '저장된 슈' }).getByRole('link').click()
    await pc.getByRole('button', { name: '이어서 기록' }).click()
    await record(pc, 'TT')
    await saved(pc)
    // 휴대폰이 받기 전에 같은 슈를 고친다.
    await phone.goto('/account')
    await syncNow(phone)
    await phone.context().setOffline(true)
    await pc.goto('/account')
    await syncNow(pc)
    // 오프라인에서 연 기록판에서 이어 기록한다.
    await phone.goto('/')
    await record(phone, 'BBB')
    await saved(phone)
    await phone.context().setOffline(false)
    await phone.goto('/account')
    await syncNow(phone)
    await pc.reload()
    await syncNow(pc)

    for (const device of [phone, pc]) {
      await device.goto('/shoes')
      const list = device.getByRole('list', { name: '저장된 슈' }).getByRole('listitem')
      await expect(list).toHaveCount(2)
      await expect(list.getByText('4판', { exact: true })).toHaveCount(1)
      await expect(list.getByText('5판', { exact: true })).toHaveCount(1)
    }
    // 어느 쪽이 사본인지는 충돌을 처리한 기기에만 표시한다.
    const copy = phone.getByRole('listitem').filter({ hasText: '충돌로 만든 사본' })
    await expect(copy).toHaveCount(1)
    await expect(copy.getByText('5판', { exact: true })).toBeVisible()
    await expectAccessible(phone)
    // 휴대폰의 기록판은 기록하던 판을 그대로 이어 간다.
    await phone.goto('/')
    await roundCount(phone, 5)
    await pc.context().close()
  })
})
