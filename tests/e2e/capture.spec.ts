// S-02 화면 연결. 시나리오와 기대값은 specs/screens/capture.yaml의 tests를 따른다.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { button, byKeyboard, expectAccessible, expectNoHorizontalOverflow, letters, openBoard, record, roundCount, saved, storedShoes } from './helpers.ts'
import { checkResults, fakeScreenShare, pickScreen, startRecording, tracking } from './screenShare.ts'

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
})
test.afterEach(() => expect(errors).toEqual([]))

const title = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const recorded = async (page: Page) => letters((await storedShoes(page))[0]) ?? ''

test('처음 연결: 확인하기 전에는 기록이 그대로이고, 시작하면 기록판에서 자동으로 기록한다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, 'BPPTB')

  await expect(title(page, '로드 위치를 맞춰 주세요')).toBeVisible()
  await expect(page.getByText('5판 · 뱅커 2 · 플레이어 2 · 타이 1')).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await checkResults(page)
  await expect(title(page, '화면에서 5판을 읽었어요')).toBeVisible()
  expect(await recorded(page)).toBe('')
  await expectNoHorizontalOverflow(page)

  await button(page, '자동 기록 시작').click()
  await expect(page).toHaveURL('/')
  await tracking(page)
  await roundCount(page, 5)
  await screen.show('BPPTBP')
  await roundCount(page, 6)
  await saved(page)
  expect(await recorded(page)).toBe('BPPTBP')
  await expectNoHorizontalOverflow(page)
})

test('슈 중간에 연결: 22판을 모두 보여 주고, 시작하면 화면과 같은 순서로 넣는다', async ({ page }) => {
  const code = 'BPPTBBPBPPPBBPBPPTBBPB'
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, code)
  await checkResults(page)

  await expect(title(page, '화면에서 22판을 읽었어요')).toBeVisible()
  // 타이는 칸을 따로 차지하지 않고 앞 판의 칸에 표시된다.
  await expect(page.getByRole('group', { name: '읽은 대로' }).getByRole('button', { name: /뱅커|플레이어/ })).toHaveCount(20)
  await button(page, '자동 기록 시작').click()
  await roundCount(page, 22)
  await saved(page)
  expect(await recorded(page)).toBe(code)
})

test('맞는 순서가 둘이면 고르기 전에는 시작할 수 없다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  // 첫 결과에 붙은 타이는 그 앞에 나왔는지 뒤에 나왔는지 화면만으로 알 수 없다.
  await pickScreen(page, screen, 'BTBPBBPPBPPBP')
  await checkResults(page)

  await expect(page.getByRole('radio')).toHaveCount(2)
  await expect(button(page, '자동 기록 시작')).toBeDisabled()
  await expectAccessible(page)
  await page.getByRole('radio').first().check()
  await button(page, '자동 기록 시작').click()
  await roundCount(page, 13)
  await saved(page)
  expect(['BTBPBBPPBPPBP', 'TBBPBBPPBPPBP']).toContain(await recorded(page))
})

test.describe('현재 슈와 다른 화면', () => {
  test('고르기 전에는 현재 슈가 바뀌지 않고, 바꾸면 되돌릴 수 있다', async ({ page }) => {
    const screen = await fakeScreenShare(page)
    await openBoard(page)
    await record(page, 'BPPB')
    await saved(page)
    await pickScreen(page, screen, 'PPBBP')
    await checkResults(page)

    await expect(page.getByText('지금 슈의 4판과 화면이 달라요. 어떻게 할지 골라 주세요.')).toBeVisible()
    await expect(button(page, '새 슈로 시작')).toBeEnabled()
    await expect(button(page, '자동 기록 시작')).toHaveCount(0)
    expect(await recorded(page)).toBe('BPPB')
    await expectNoHorizontalOverflow(page)

    await button(page, '지금 슈를 화면대로 바꾸기').click()
    await tracking(page)
    await roundCount(page, 5)
    await saved(page)
    expect(await recorded(page)).toBe('PPBBP')
    await page.locator('.toast').getByRole('button', { name: '되돌리기' }).click()
    await roundCount(page, 4)
    await saved(page)
    expect(await recorded(page)).toBe('BPPB')
  })

  test('새 슈로 시작하면 지금 슈는 닫아 두고 화면의 판으로 새 슈를 만든다', async ({ page }) => {
    const screen = await fakeScreenShare(page)
    await openBoard(page)
    await record(page, 'BPPB')
    await saved(page)
    await pickScreen(page, screen, 'PPBBP')
    await checkResults(page)

    await button(page, '새 슈로 시작').click()
    await tracking(page)
    await roundCount(page, 5)
    await saved(page)
    const shoes = await storedShoes(page)
    expect(shoes.map((shoe) => `${shoe.status} ${letters(shoe)}`).toSorted()).toEqual(['active PPBBP', 'closed BPPB'])
  })
})

test('검은 화면: 읽을 수 없다고 알리고 영역 맞추기로 넘어가지 않는다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  await screen.showBlack()
  await button(page, '화면 선택').click()

  await expect(page.getByText('이 화면은 읽을 수 없어요. 수동으로 입력해 주세요')).toBeVisible()
  await expect(title(page, '로드 위치를 맞춰 주세요')).toHaveCount(0)
  await expect(button(page, '이 위치로 결과 확인')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page)

  await screen.show('BPP')
  await button(page, '다른 화면 선택').click()
  await checkResults(page)
  await expect(title(page, '화면에서 3판을 읽었어요')).toBeVisible()
})

test('두 번째 연결은 짧게: 저장된 영역을 써서 결과 확인부터 시작한다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPP')
  await saved(page)

  // 화면 공유는 새로 고치면 끊기지만 맞춘 영역은 남는다.
  await page.reload()
  await roundCount(page, 3)
  await pickScreen(page, screen, 'BPPB')
  await expect(title(page, '읽은 결과를 확인해 주세요')).toBeVisible()
  await expect(page.getByText('지금 슈의 3판에 이어서 1판을 더하고 자동 기록을 시작해요.')).toBeVisible()
  await button(page, '자동 기록 시작').click()
  await roundCount(page, 4)
  await saved(page)
  expect(await recorded(page)).toBe('BPPB')
})

test('설정에서 저장된 영역을 지우면 다음 연결에서 위치를 다시 맞춘다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, 'BPP')
  await checkResults(page)

  await page.getByRole('link', { name: '설정', exact: true }).click()
  const area = page.getByRole('list', { name: '저장된 화면 영역' }).getByRole('listitem')
  await expect(area).toContainText('1280×720 화면')
  await expectAccessible(page)
  await area.getByRole('button').click()
  await expect(page.locator('.toast')).toContainText('저장된 영역을 삭제했어요')
  await expect(area).toHaveCount(0)
  await expectNoHorizontalOverflow(page)

  await page.getByRole('link', { name: '기록판', exact: true }).click()
  await pickScreen(page, screen, 'BPP')
  await expect(title(page, '로드 위치를 맞춰 주세요')).toBeVisible()
  await expect(page.getByText('로드 판이 읽혀요')).toBeVisible()
  await expect(title(page, '읽은 결과를 확인해 주세요')).toHaveCount(0)
})

test('화면을 고르지 않으면 기록판으로 돌아가 직접 입력할 수 있다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await button(page, '자동 인식 시작').click()
  await expect(title(page, '라이브 화면을 골라 주세요')).toBeVisible()
  await expectAccessible(page)
  await screen.cancelNext()
  await button(page, '화면 선택').click()

  await expect(page).toHaveURL('/')
  await expect(page.locator('.toast')).toContainText('화면을 고르지 않았어요')
  await record(page, 'B')
  await roundCount(page, 1)
})

test('자동 기록 중에 공유가 끝나면 기록은 남고, 다시 연결하면 놓친 판을 이어서 넣는다', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await startRecording(page, screen, 'BPP')

  await screen.end()
  await expect(page.getByText('화면 연결이 끊겼어요', { exact: true })).toBeVisible()
  await expectAccessible(page)
  await record(page, 'B')
  await roundCount(page, 4)

  await screen.show('BPPBBT')
  await page.getByRole('link', { name: '다시 연결' }).click()
  await button(page, '화면 선택').click()
  await expect(page.getByText('지금 슈의 4판에 이어서 2판을 더하고 자동 기록을 시작해요.')).toBeVisible()
  await button(page, '자동 기록 시작').click()
  await roundCount(page, 6)
  await saved(page)
  expect(await recorded(page)).toBe('BPPBBT')
})

test('위치 맞추기: 모서리를 방향키로 옮기고, 자동으로 맞추면 제자리로 돌아온다. axe 위반 0건', async ({ page }) => {
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, 'BPPTB')
  await expect(page.getByText('로드 판이 읽혀요')).toBeVisible()
  await expectAccessible(page)

  const corner = page.getByRole('button', { name: /^왼쪽 위 모서리/ })
  const found = await corner.getAttribute('aria-label')
  const x = Number(/가로 (\d+)px/.exec(found ?? '')?.[1])
  expect(x).toBeGreaterThan(300)
  await corner.focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(corner).toHaveAccessibleName(new RegExp(`가로 ${x - 10}px`))
  await page.keyboard.press('ArrowLeft')
  await expect(corner).toHaveAccessibleName(new RegExp(`가로 ${x - 11}px`))
  await button(page, '자동으로 맞추기').click()
  await expect(corner).toHaveAccessibleName(found ?? '')

  await checkResults(page)
  await expectAccessible(page)
})

test('키보드만으로 연결하고, 확인 요청에 답하고, 자동 인식을 끈다', async ({ page }) => {
  const { go, press } = byKeyboard(page)
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await press(button(page, '자동 인식 시작'))
  await screen.show('BPPB')
  await press(button(page, '화면 선택'))

  const corner = page.getByRole('button', { name: /^왼쪽 위 모서리/ })
  await go(corner)
  const place = await corner.getAttribute('aria-label')
  await page.keyboard.press('ArrowRight')
  await expect(corner).not.toHaveAccessibleName(place ?? '')
  await page.keyboard.press('ArrowLeft')
  await expect(corner).toHaveAccessibleName(place ?? '')
  await press(button(page, '이 위치로 결과 확인'))

  // 읽은 칸은 Tab으로 한 번에 마지막 칸에 들어가고 화살표로 옮긴다.
  const cell = button(page, '2열 1행 플레이어')
  await go(button(page, '3열 1행 뱅커'))
  await page.keyboard.press('ArrowLeft')
  await expect(cell).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(cell).toBeFocused()
  await press(button(page, '자동 기록 시작'))
  await tracking(page)
  await roundCount(page, 4)

  await screen.show('BPBB')
  await expect(button(page, '확인하기')).toBeVisible({ timeout: 10_000 })
  await press(button(page, '확인하기'))
  await press(page.getByRole('dialog').getByRole('button', { name: '화면대로 고치기' }))
  await tracking(page)
  await saved(page)
  expect(await recorded(page)).toBe('BPBB')
  await press(button(page, '자동 인식 끄기'))
  await expect(button(page, '자동 인식 시작')).toBeVisible()
})
