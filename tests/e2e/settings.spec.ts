// S-05 설정. 시나리오와 기대값은 specs/screens/settings.yaml의 tests를 따른다.
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { parseShoeExport } from '../../packages/core/src/index.ts'
import { expectAccessible, nextStep, record, saved } from './helpers.ts'

let errors: string[]
const watch = (page: Page) => {
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
}
test.beforeEach(({ page }) => {
  errors = []
  watch(page)
})
test.afterEach(() => expect(errors).toEqual([]))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WINNERS = { B: 'banker', P: 'player', T: 'tie' } as const
const START = Date.UTC(2026, 11, 23, 5)

function shoe(n: number, title: string, text: string, status: 'active' | 'closed' = 'closed') {
  const startedAt = START + n * 3_600_000
  const rounds = [...text].map((letter, index) => ({
    id: `r${n}-${index + 1}`,
    winner: WINNERS[letter as keyof typeof WINNERS],
    playerPair: index === 1,
    bankerPair: index === 0,
    source: 'manual' as const,
    recordedAt: startedAt + index * 1000,
  }))
  return { id: id(n), title, status, rounds, startedAt, updatedAt: startedAt, revision: 0, schemaVersion: 1 as const }
}
const three = () => [shoe(1, '첫째', 'BPPTB'), shoe(2, '둘째', 'BB'), shoe(3, '셋째', 'PBT', 'active')]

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
    { shoes, settings: { locale: 'ko', onboardingAcceptedAt: 1, ...settings } },
  )
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

const readStore = (page: Page, name: 'shoes' | 'outbox' | 'settings') =>
  page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('baccarat-scoreboard')
      request.onsuccess = () => resolve(request.result)
    })
    const request = db.transaction(name).objectStore(name).getAll()
    const all = await new Promise<unknown[]>((resolve) => (request.onsuccess = () => resolve(request.result)))
    db.close()
    return all
  }, name)

const settingsMap = async (page: Page) =>
  Object.fromEntries((await readStore(page, 'settings') as { key: string; value: unknown }[]).map((row) => [row.key, row.value]))

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

/** 화면의 글과 읽어 주는 이름 가운데 한글이 남은 것. 언어 이름(lang="ko")은 뺀다. */
const korean = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = []
    const add = (element: Element, text: string | null) => {
      if (text && /[가-힣]/.test(text) && !element.closest('body [lang="ko"]')) found.push(text.trim())
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) add(walker.currentNode.parentElement!, walker.currentNode.textContent)
    for (const element of document.body.querySelectorAll('*')) {
      for (const name of ['aria-label', 'aria-valuetext', 'title', 'placeholder', 'alt']) add(element, element.getAttribute(name))
    }
    add(document.body, document.title)
    return found
  })

/** 새로고침하면 사라지는 표시 */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { kept: boolean }).kept = true))
const kept = (page: Page) => page.evaluate(() => (window as unknown as { kept?: boolean }).kept === true)

const nav = async (page: Page, name: string) => {
  const link = page.getByRole('link', { name, exact: true }).filter({ visible: true })
  await link.first().click()
}

const fontUse = (page: Page) =>
  page.evaluate(() => ({
    family: getComputedStyle(document.body).fontFamily,
    loaded: [...document.fonts].filter((face) => face.family.includes('Noto Sans SC') && face.status === 'loaded').length,
    faces: [...document.fonts].filter((face) => face.family.includes('Noto Sans SC')).length,
  }))

test('언어 바꾸기: 새로고침 없이 모든 문구와 aria-label, 글꼴이 바뀌고 다시 열어도 유지된다', async ({ page }) => {
  // 이름을 짓지 않은 슈는 언어에 맞는 날짜로 부른다.
  await seed(page, [shoe(1, '', 'BPPTB'), shoe(3, '', 'PBT', 'active')])
  const before = await fontUse(page)
  expect(before.family).not.toContain('Noto Sans SC')
  expect(before.faces).toBe(0)
  await mark(page)

  await page.getByRole('radio', { name: '简体中文' }).check()
  await expect(page.getByRole('heading', { level: 1, name: '设置' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await expect.poll(async () => (await fontUse(page)).loaded).toBeGreaterThan(0)
  expect((await fontUse(page)).family).toContain('Noto Sans SC')
  expect(await korean(page)).toEqual([])
  await expectAccessible(page)
  await noOverflow(page)

  await nav(page, '靴记录')
  await expect(page.getByRole('list', { name: '已保存的靴' })).toBeVisible()
  expect(await korean(page)).toEqual([])
  await page.getByRole('list', { name: '已保存的靴' }).getByRole('link').first().click()
  await expect(page.getByRole('table', { name: '各局列表' })).toBeVisible()
  expect(await korean(page)).toEqual([])

  await page.getByRole('button', { name: '继续记录' }).click()
  await expect(page.getByRole('button', { name: '庄', exact: true })).toBeVisible()
  await expect(page.getByText('已保存', { exact: true })).toBeVisible()
  expect(await korean(page)).toEqual([])
  expect(await kept(page)).toBe(true)

  await page.reload()
  await expect(page.getByRole('button', { name: '庄', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await page.goto('/settings')
  await expect(page.getByRole('radio', { name: '简体中文' })).toBeChecked()
  await expect.poll(async () => (await fontUse(page)).loaded).toBeGreaterThan(0)
})

test('표시 문자는 언어와 별개: 구슬판의 문자만 바뀌고 안내는 한국어로 남는다', async ({ page }) => {
  await seed(page, [shoe(3, '셋째', 'PBT', 'active')])
  await mark(page)
  await page.getByRole('radio', { name: '庄 / 闲 / 和' }).check()
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')

  await nav(page, '슈 기록')
  await nav(page, '셋째')
  const beads = page.getByRole('img', { name: /^구슬판/ }).locator('text')
  await expect(beads).toHaveText(['闲', '庄', '和'])
  await page.getByRole('button', { name: '이어서 기록' }).click()
  await expect(beads).toHaveText(['闲', '庄', '和'])
  await expect(page.getByText('저장됨', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeVisible()
  expect(await kept(page)).toBe(true)
  await page.reload()
  await expect(beads).toHaveText(['闲', '庄', '和'])
})

test('표시 문자는 언어와 별개: 입력 버튼의 문자도 바뀐다', async ({ page }) => {
  await seed(page, [], { markStyle: 'hanzi' })
  await page.goto('/')
  await expect(page.locator('.result-buttons button')).toHaveText([/闲/, /和/, /庄/])
})

async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '전체 내보내기' }).click()])
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') }
}

test('전체 내보내기: JSON 파일 하나에 슈 3개와 모든 판이 들어 있다', async ({ page }) => {
  await seed(page, three())
  const file = await download(page)
  expect(file.name).toMatch(/^baccarat-scoreboard-\d{4}-\d{2}-\d{2}\.json$/)
  const parsed = parseShoeExport(file.text)
  expect(parsed.ok).toBe(true)
  const shoes = parsed.ok ? [...parsed.value].sort((a, b) => a.id.localeCompare(b.id)) : []
  expect(shoes).toEqual(three())
})

test('기록판에서 방금 넣은 판도 전체 내보내기에 들어 있다', async ({ page }) => {
  await seed(page, three())
  await nav(page, '기록판')
  await nextStep(page)
  await record(page, 'PP')
  await saved(page)
  // 휴대폰의 기록판은 메뉴 버튼 안에 링크가 있다.
  const menu = page.getByRole('button', { name: '메뉴 열기' })
  if (await menu.isVisible()) await menu.click()
  await nav(page, '설정')
  const parsed = parseShoeExport((await download(page)).text)
  expect(parsed.ok && parsed.value.find((item) => item.id === id(3))!.rounds.map((round) => round.winner)).toEqual(['player', 'banker', 'tie', 'player', 'player'])
})

test('백업 가져오기: 기기 기록을 지운 뒤 내보낸 파일로 모두 되돌린다', async ({ page }) => {
  await seed(page, three())
  const { text } = await download(page)
  await page.getByRole('button', { name: '기기 기록 삭제' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '삭제', exact: true }).click()
  await expect(page.getByText('내보낼 슈가 없어요.')).toBeVisible()

  const dialog = page.getByRole('dialog')
  const choose = async (content: string) => {
    const open = page.getByRole('button', { name: '백업 가져오기' })
    await open.focus()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
    await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })
  }
  await choose(text.slice(0, -10))
  await expect(page.getByRole('alert')).toContainText('내용이 깨졌어요')
  await choose(text)
  await expect(dialog).toContainText('새로 넣을 슈: 3개')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expectAccessible(page)
  await noOverflow(page)
  await dialog.getByRole('button', { name: '가져오기', exact: true }).click()
  await expect(page.getByText('슈 3개를 가져왔어요')).toBeVisible()
  await expect(dialog).toBeHidden()

  await page.reload()
  const stored = ((await readStore(page, 'shoes')) as ReturnType<typeof three>).sort((a, b) => a.id.localeCompare(b.id))
  expect(stored).toEqual(three().map((item) => ({ ...item, status: 'closed', updatedAt: expect.any(Number) })))
  await choose(text)
  await expect(dialog).toContainText('이 파일에는 새로 넣을 슈가 없어요.')
})

test('기기 기록 삭제: 슈는 모두 사라지고 언어, 설정, 첫 방문 확인은 남는다', async ({ page }) => {
  await seed(page, three(), { locale: 'en', markStyle: 'hanzi', leftHanded: true, onboardingAcceptedAt: 12345 })
  const open = page.getByRole('button', { name: 'Delete device records' })

  await open.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Shoes to delete from this device: 3')
  await expect(dialog).toContainText('Deleted records cannot be recovered.')
  await expectAccessible(page)
  await noOverflow(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(await readStore(page, 'shoes')).toHaveLength(3)

  await open.click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Device records deleted')).toBeVisible()
  await expect(page.getByText('There are no shoes to export.')).toBeVisible()
  expect(await readStore(page, 'shoes')).toEqual([])
  expect(await readStore(page, 'outbox')).toEqual([])
  expect(await settingsMap(page)).toMatchObject({ locale: 'en', markStyle: 'hanzi', leftHanded: true, onboardingAcceptedAt: 12345 })

  await page.reload()
  await expect(page.getByRole('radio', { name: 'English' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Left-handed layout' })).toBeChecked()
  await nav(page, 'Shoes')
  await expect(page.getByText('No saved shoes')).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Banker', exact: true })).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await readStore(page, 'shoes')).toEqual([])
})

test('입력 설정은 바로 저장되고 새로고침해도 남는다', async ({ page }) => {
  await seed(page, [])
  const names = ['진동', '왼손 배치', '키보드 단축키', '확인 요청 소리']
  const expected = [false, true, false, true]
  for (const name of names) await page.getByRole('switch', { name }).click()
  await expect.poll(() => settingsMap(page)).toMatchObject({ haptics: false, leftHanded: true, shortcutsEnabled: false, holdSound: true })
  await page.reload()
  for (const [index, name] of names.entries()) await expect(page.getByRole('switch', { name })).toBeChecked({ checked: expected[index]! })
})

test('고대비 모드에서도 스위치의 켬과 끔이 다르게 보인다', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await seed(page, [])
  const toggle = page.getByRole('switch', { name: '왼손 배치' })
  const track = toggle.locator('.switch-track')
  const off = await track.screenshot({ animations: 'disabled' })
  await toggle.click()
  await expect(toggle).toBeChecked()
  expect((await track.screenshot({ animations: 'disabled' })).equals(off)).toBe(false)
})

test('두 탭의 설정이 함께 바뀐다', async ({ page, context }) => {
  await seed(page, [])
  const other = await context.newPage()
  watch(other)
  await other.goto('/settings')
  await expect(other.getByRole('radio', { name: '한국어' })).toBeChecked()

  await page.getByRole('radio', { name: 'English' }).check()
  await expect(other.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await other.getByRole('switch', { name: 'Left-handed layout' }).click()
  await expect(page.getByRole('switch', { name: 'Left-handed layout' })).toBeChecked()
  await other.getByRole('radio', { name: '简体中文' }).check()
  await expect(page.getByRole('heading', { level: 1, name: '设置' })).toBeVisible()
  await expect.poll(async () => (await fontUse(page)).loaded).toBeGreaterThan(0)
})

for (const [locale, title] of [['ko', '설정'], ['en', 'Settings'], ['zh-Hans', '设置']] as const) {
  test(`설정 접근성과 폭 (${locale})`, async ({ page }) => {
    await seed(page, three(), { locale })
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expectAccessible(page)
    await noOverflow(page)
    await expect(page.locator('a[href="/account"]')).toHaveCount(1)
    await expect(page.locator('a[href="/capture"]')).toHaveCount(0)
  })
}

test('설정의 링크는 안내, 약관, 개인정보처리방침으로 이동한다', async ({ page }) => {
  await seed(page, [])
  const links = page.getByRole('navigation', { name: '안내와 계정' })
  for (const [name, path] of [['안내', '/about'], ['이용약관', '/terms'], ['개인정보처리방침', '/privacy']] as const) {
    await links.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByRole('heading', { level: 1, name: '안내와 약관' })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  }
})
