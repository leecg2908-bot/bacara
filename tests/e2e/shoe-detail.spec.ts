// S-04 슈 상세. 시나리오와 기대값은 specs/screens/shoe-detail.yaml의 tests를 따른다.
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { parseShoeExport } from '../../packages/core/src/index.ts'
import { expectAccessible, record, roundCount, saved } from './helpers.ts'

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
})
test.afterEach(() => expect(errors).toEqual([]))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WINNERS = { B: 'banker', P: 'player', T: 'tie' } as const
const START = Date.UTC(2026, 11, 23, 5)

/** 'BPbT'처럼 쓴다. 결과 뒤의 b, p는 뱅커 페어, 플레이어 페어다. */
function shoe(n: number, title: string, text: string, status: 'active' | 'closed' = 'closed') {
  const rounds = [...text.matchAll(/([BPT])([bp]*)/g)].map((match, index) => ({
    id: `r${n}-${index + 1}`,
    winner: WINNERS[match[1] as keyof typeof WINNERS],
    playerPair: match[2]!.includes('p'),
    bankerPair: match[2]!.includes('b'),
    source: (['manual', 'auto', 'confirmed'] as const)[index % 3]!,
    recordedAt: START + index * 40_000,
  }))
  const startedAt = START + n * 1000
  return { id: id(n), title, status, rounds, startedAt, updatedAt: startedAt, revision: 0, schemaVersion: 1 as const }
}

// 앞의 12판은 두 판씩 번갈아 나온다. 로드를 손으로 계산할 수 있다.
const FIRST_12 = 'BBPPBBPPBBPP'
const REST_31 = 'BTPbBBBpPTTPBPbpBBPPPBTPBBPPTPBTBPB'
const long = () => shoe(1, '긴 슈', FIRST_12 + REST_31)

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

/** shoes와 outbox의 모든 값을 문자열 그대로 읽는다. */
const dump = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('baccarat-scoreboard')
      request.onsuccess = () => resolve(request.result)
    })
    const read = (name: string) => {
      const request = db.transaction(name).objectStore(name).getAll()
      return new Promise<unknown[]>((resolve) => (request.onsuccess = () => resolve(request.result)))
    }
    const text = JSON.stringify({ shoes: await read('shoes'), outbox: await read('outbox') })
    db.close()
    return text
  })

interface StoredShoe {
  id: string
  title: string
  status: string
  rounds: { id: string; winner: string }[]
  deletedAt?: number
}
const storedShoes = async (page: Page) => (JSON.parse(await dump(page)) as { shoes: StoredShoe[] }).shoes

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

const slider = (page: Page) => page.getByRole('slider', { name: '볼 시점' })
const roads = (page: Page) => page.getByRole('region', { name: '로드', exact: true })
const tableRows = (page: Page) => page.getByRole('table', { name: '판 목록' }).locator('tbody tr')

test('지난 시점 되짚기: 12판까지의 로드와 問路를 보이고 끝으로 옮기면 43판이 모두 보인다', async ({ page }) => {
  const value = long()
  expect(value.rounds).toHaveLength(43)
  await seed(page, [value])
  await page.goto(`/shoes/${id(1)}`)
  await expect(slider(page)).toHaveValue('43')
  const before = await dump(page)

  await slider(page).fill('12')
  await expect(page.getByText('12 / 43판')).toBeVisible()
  const board = roads(page)
  await expect(board.getByRole('img', { name: '대로, 12판, 마지막 결과 플레이어 2연속' })).toBeVisible()
  await expect(board.getByRole('img', { name: '구슬판, 12판, 마지막 결과 플레이어 2연속' })).toBeVisible()
  await expect(board.getByRole('img', { name: '대안로, 9칸, 마지막 칸 빨강' })).toBeVisible()
  await expect(board.getByRole('img', { name: '소로, 7칸, 마지막 칸 빨강' })).toBeVisible()
  await expect(board.getByRole('img', { name: '갑충로, 5칸, 마지막 칸 빨강' })).toBeVisible()
  await expect(page.getByRole('button', { name: '다음이 뱅커면 대안로 빨강, 소로 빨강, 갑충로 빨강' })).toBeVisible()
  await expect(page.getByRole('button', { name: '다음이 플레이어면 대안로 파랑, 소로 파랑, 갑충로 파랑' })).toBeVisible()
  await expect(tableRows(page)).toHaveCount(43)
  await expect(tableRows(page).nth(11)).toHaveAttribute('aria-current', 'true')

  // 방향키, 구슬판, 판 목록으로도 시점을 옮긴다.
  await slider(page).press('ArrowLeft')
  await expect(page.getByText('11 / 43판')).toBeVisible()
  await board.getByRole('button', { name: '1판 뱅커 시점 보기' }).click()
  await expect(page.getByText('1 / 43판')).toBeVisible()
  await page.getByRole('button', { name: '20, 이 판 시점 보기' }).click()
  await expect(page.getByText('20 / 43판')).toBeVisible()
  await slider(page).press('Home')
  await expect(board.getByRole('img', { name: '대로, 기록 없음' })).toBeVisible()

  await slider(page).press('End')
  await expect(page.getByText('43 / 43판')).toBeVisible()
  await expect(board.getByRole('img', { name: /^구슬판, 43판/ })).toBeVisible()
  await expect(board.getByRole('img', { name: /^구슬판/ }).locator('[data-mark]')).toHaveCount(43)
  // 타이는 대로의 칸을 따로 만들지 않는다.
  const ties = value.rounds.filter((round) => round.winner === 'tie').length
  await expect(board.getByRole('img', { name: /^대로/ }).locator('[data-mark]')).toHaveCount(43 - ties)

  // 되짚기는 저장된 기록을 바이트까지 바꾸지 않는다.
  expect(await dump(page)).toBe(before)
  await page.reload()
  await expect(slider(page)).toHaveValue('43')
  expect(await dump(page)).toBe(before)
})

async function download(page: Page, button: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') }
}

test('내보내기: CSV와 JSON의 판 수, 순서, 결과, 페어가 화면과 같고 수식 이름은 실행되지 않는다', async ({ page }) => {
  await seed(page, [long()])
  await page.goto(`/shoes/${id(1)}`)
  await page.getByLabel('슈 이름').fill('=1+1')
  await page.getByRole('button', { name: '이름 저장' }).click()
  await expect(page.getByText('이름을 저장했어요')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: '=1+1' })).toBeVisible()

  await expect(tableRows(page)).toHaveCount(43)
  const shown = await tableRows(page).evaluateAll((list) =>
    list.map((row) => {
      const cells = [...row.querySelectorAll('td')].map((cell) => cell.textContent!.trim())
      return { number: cells[0]!, result: cells[1]!, pair: cells[2]! }
    }),
  )
  const winner = { banker: '뱅커', player: '플레이어', tie: '타이' } as Record<string, string>

  const csv = await download(page, 'CSV 내보내기')
  expect(csv.name).toMatch(/\.csv$/)
  expect(csv.text.startsWith('\uFEFF')).toBe(true)
  // 이 슈의 값에는 쉼표나 줄바꿈이 없다.
  const [header, ...lines] = csv.text.slice(1).trimEnd().split('\r\n').map((line) => line.split(','))
  expect(lines).toHaveLength(43)
  const column = (line: string[], name: string) => line[header!.indexOf(name)]!
  expect(lines.map((line) => column(line, 'title'))).toEqual(Array(43).fill("'=1+1"))
  expect(
    lines.map((line) => ({
      number: column(line, 'hand_number'),
      result: winner[column(line, 'winner')],
      pair: (column(line, 'banker_pair') === 'true' ? '뱅커 페어' : '') + (column(line, 'player_pair') === 'true' ? '플레이어 페어' : '') || '없음',
    })),
  ).toEqual(shown)

  const json = await download(page, 'JSON 내보내기')
  expect(json.name).toMatch(/\.json$/)
  const parsed = parseShoeExport(json.text)
  expect(parsed.ok).toBe(true)
  const original = (JSON.parse(await dump(page)) as { shoes: unknown[] }).shoes
  expect(parsed.ok && parsed.value).toEqual(original)
  expect(parsed.ok && parsed.value[0]!.title).toBe('=1+1')
  expect(parsed.ok && parsed.value[0]!.rounds).toEqual(long().rounds)
})

test('이어서 기록: 기록 중이던 슈는 닫히고 고른 슈의 마지막 판 뒤에 붙는다', async ({ page }) => {
  await seed(page, [shoe(1, '닫힌 슈', 'PPT'), shoe(2, '기록 중 슈', 'BB', 'active')])
  await page.goto(`/shoes/${id(1)}`)
  await page.getByRole('button', { name: '이어서 기록' }).click()
  await expect(page).toHaveURL(/\/$/)
  await roundCount(page, 3)
  await record(page, 'B')
  await saved(page)
  await roundCount(page, 4)

  const check = async () => {
    const all = await storedShoes(page)
    const resumed = all.find((item) => item.id === id(1))!
    const other = all.find((item) => item.id === id(2))!
    expect(all).toHaveLength(2)
    expect(resumed.status).toBe('active')
    expect(resumed.rounds.map((round) => round.winner)).toEqual(['player', 'player', 'tie', 'banker'])
    expect(resumed.rounds.slice(0, 3).map((round) => round.id)).toEqual(['r1-1', 'r1-2', 'r1-3'])
    expect(other.status).toBe('closed')
    expect(other.rounds.map((round) => round.id)).toEqual(['r2-1', 'r2-2'])
  }
  await check()
  await page.reload()
  await roundCount(page, 4)
  await check()
})

test('판의 카드: 판을 옮겨도 아래의 표가 움직이지 않고, 좁은 화면에서 넘치지 않는다', async ({ page }) => {
  // 셋째 카드까지 가장 넓은 카드인 판, 카드가 없는 판, 규칙에 맞지 않는 판
  const cards = [[0, 0, 0, 0, 0, 0], undefined, [1, 4, 2, 0, 0, 5]]
  const value = shoe(1, '카드가 든 슈', 'TPB')
  await seed(page, [{ ...value, rounds: value.rounds.map((round, index) => ({ ...round, ...(cards[index] && { cards: cards[index] }) })) }])
  await page.goto(`/shoes/${id(1)}`)
  const table = page.getByRole('table', { name: '판 목록' })
  const top = async () => Math.round(await table.evaluate((element) => element.getBoundingClientRect().top + window.scrollY))

  await expect(page.getByRole('region', { name: '3판에 기록된 카드' })).toContainText('바카라 규칙에 맞지 않는 카드예요')
  const tops = [await top()]
  await noOverflow(page)
  await expectAccessible(page)
  await slider(page).fill('2')
  await expect(page.getByText('2판에는 기록된 카드가 없어요')).toBeVisible()
  tops.push(await top())
  await slider(page).fill('1')
  await expect(page.getByRole('region', { name: '1판에 기록된 카드' }).getByRole('listitem')).toHaveCount(6)
  tops.push(await top())
  await noOverflow(page)
  expect(new Set(tops).size, tops.join(', ')).toBe(1)
})

test('없는 슈: 안내와 슈 기록으로 가는 버튼을 보여 준다', async ({ page }) => {
  await seed(page, [])
  for (const path of ['/shoes/00000000-0000-4000-8000-999999999999', '/shoes/no-such-shoe']) {
    await page.goto(path)
    await expect(page.getByText('슈를 찾을 수 없어요')).toBeVisible()
  }
  await expectAccessible(page)
  await noOverflow(page)
  await page.getByRole('link', { name: '슈 기록으로' }).click()
  await expect(page).toHaveURL(/\/shoes$/)
})

test('삭제하면 슈 기록으로 가고, 알림이 끝나면 지워져 주소로 열어도 없다', async ({ page }) => {
  await page.clock.install()
  await seed(page, [shoe(1, '지울 슈', 'BPB'), shoe(2, '남을 슈', 'P')])
  await page.goto(`/shoes/${id(1)}`)
  await page.getByRole('button', { name: '삭제', exact: true }).click()
  await expect(page).toHaveURL(/\/shoes$/)
  await page.mouse.move(0, 0)
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeVisible()
  await expect(page.getByRole('link', { name: '지울 슈' })).toHaveCount(0)
  await page.clock.runFor(8100)
  await expect.poll(async () => (await storedShoes(page)).map((item) => item.id)).toEqual([id(2)])
  await page.goto(`/shoes/${id(1)}`)
  await expect(page.getByText('슈를 찾을 수 없어요')).toBeVisible()
})

test('삭제를 되돌리면 상세를 다시 열 수 있다', async ({ page }) => {
  await seed(page, [shoe(1, '지울 슈', 'BPB')])
  await page.goto(`/shoes/${id(1)}`)
  await page.getByRole('button', { name: '삭제', exact: true }).click()
  await page.getByRole('button', { name: '되돌리기' }).click()
  await page.getByRole('link', { name: '지울 슈' }).click()
  await expect(tableRows(page)).toHaveCount(3)
})

for (const [locale, table] of [['ko', '판 목록'], ['en', 'Round list'], ['zh-Hans', '各局列表']] as const) {
  test(`상세 접근성과 폭 (${locale})`, async ({ page }) => {
    await seed(page, [{ ...long(), title: 'W'.repeat(60), conflictOf: id(9) }], { locale })
    await page.goto(`/shoes/${id(1)}`)
    await expect(page.getByRole('table', { name: table })).toBeVisible()
    await expectAccessible(page)
    await noOverflow(page)
  })
}
