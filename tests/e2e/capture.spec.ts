// S-02 화면 연결. 시나리오와 기대값은 specs/screens/capture.yaml의 tests를 따른다.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { button, byKeyboard, expectAccessible, expectNoHorizontalOverflow, letters, nextStep, openBoard, record, roundCount, saved, storedShoes } from './helpers.ts'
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

// 사파리·파이어폭스에는 MediaStreamTrackProcessor가 없어 video에서 한 장씩 꺼내는 대체 경로를 쓴다.
// 크로미엄에서 그 API만 지워, 실제 Worker의 pictures→grab→bitmap 합성(drawImage) 경로를 끝까지 검증한다.
test('MediaStreamTrackProcessor가 없는 브라우저도 대체 경로로 같은 결과를 읽고 기록한다', async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'MediaStreamTrackProcessor'))
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, 'BPPTB')
  await checkResults(page)
  await expect(title(page, '화면에서 5판을 읽었어요')).toBeVisible()

  await button(page, '자동 기록 시작').click()
  await tracking(page)
  await roundCount(page, 5)
  // 추적 중의 새 판도 같은 경로로 읽힌다. 같은 비트맵이 반복돼도(mayRepeat) 새 판을 놓치지 않아야 한다.
  await screen.show('BPPTBP')
  await roundCount(page, 6)
  await saved(page)
  expect(await recorded(page)).toBe('BPPTBP')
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

test('타이가 많으면 이어서 나온 곳을 정한 뒤 화면과 같은 순서로 시작한다', async ({ page }) => {
  const code = 'BPPTTBTPPBBTTTPBPTBB'
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await pickScreen(page, screen, code)
  await checkResults(page)

  await expect(page.getByText('자리를 정할 타이가 3번 남았어요.')).toBeVisible()
  await expect(button(page, '자동 기록 시작')).toBeDisabled()
  await expectAccessible(page)
  await expectNoHorizontalOverflow(page)
  await button(page, '2열 2행 플레이어 다음: 타이 늘리기').click()
  // 휴대폰에서는 화면이 굴러가 다음 버튼이 방금 누른 자리에 온다.
  await nextStep(page)
  await button(page, '5열 2행 뱅커 다음: 타이 늘리기').click()
  // 막힌 버튼으로 바뀌어도 초점이 남아 키보드로 이어서 누를 수 있다.
  await page.keyboard.press('Enter')
  await expect(page.getByText('타이의 자리를 모두 정했어요.')).toBeVisible()
  await button(page, '자동 기록 시작').click()
  await roundCount(page, code.length)
  await saved(page)
  expect(await recorded(page)).toBe(code)
  // 시작한 뒤에는 다음 판을 스스로 이어서 기록한다.
  await screen.show(`${code}P`)
  await roundCount(page, code.length + 1)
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

  // 화면이 보이기 시작하면 다음 단계로 넘어가 이 버튼이 사라지므로 먼저 누른다.
  await button(page, '다른 화면 선택').click()
  await screen.show('BPP')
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
  await expect(page.locator('.toast')).toContainText('화면을 연결하지 않았어요')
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
  // 그림이 작아져도 손잡이는 손가락으로 누를 수 있어야 한다.
  const handles = page.locator('.region-handle')
  await expect(handles).toHaveCount(5)
  for (const handle of await handles.all()) {
    const box = await handle.boundingBox()
    expect(Math.min(box?.width ?? 0, box?.height ?? 0), (await handle.getAttribute('data-handle')) ?? '').toBeGreaterThanOrEqual(44)
  }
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

test('밝은 화면 위에서도 모서리 손잡이의 초점이 보인다', async ({ page }) => {
  const screen = await fakeScreenShare(page, '#fff')
  await openBoard(page)
  await pickScreen(page, screen, 'BPPTB')
  await expect(page.getByText('로드 판이 읽혀요')).toBeVisible()

  for (const name of [/^왼쪽 위 모서리/, /^오른쪽 아래 모서리/]) {
    const corner = page.getByRole('button', { name })
    // 마우스를 쓴 뒤에 focus()만 하면 초점 표시가 그려지지 않는다.
    await corner.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(corner).toBeFocused()
    const box = (await corner.boundingBox())!
    const focused = await page.screenshot({ clip: box, scale: 'css' })
    await corner.blur()
    const blurred = await page.screenshot({ clip: box, scale: 'css' })
    expect(await clearPixels(page, blurred, focused), String(name)).toBeGreaterThan(150)
  }
})

/** 두 그림에서 색의 대비가 3 이상으로 바뀐 화소 수 */
function clearPixels(page: Page, before: Buffer, after: Buffer) {
  return page.evaluate(
    async (pictures) => {
      const [first, second] = await Promise.all(
        pictures.map(async (text) => {
          const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
          context.drawImage(image, 0, 0)
          return context.getImageData(0, 0, image.width, image.height).data
        }),
      )
      const light = (data: Uint8ClampedArray, at: number) =>
        [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
          const value = data[at + channel]! / 255
          return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        }, 0.05)
      let count = 0
      for (let at = 0; at < first!.length; at += 4) {
        const [a, b] = [light(first!, at), light(second!, at)]
        if (Math.max(a, b) / Math.min(a, b) >= 3) count += 1
      }
      return count
    },
    [before.toString('base64'), after.toString('base64')],
  )
}

test('저장에 실패해 새 슈를 시작하지 못하면 누른 버튼에 초점이 남는다', async ({ page }) => {
  // 저장 공간이 모자랄 때처럼 쓰는 트랜잭션을 중단시킨다.
  await page.addInitScript(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof original>) {
      const transaction = original.apply(this, args)
      if ((window as { failWrites?: boolean }).failWrites && args[1] === 'readwrite') setTimeout(() => transaction.abort())
      return transaction
    }
  })
  const screen = await fakeScreenShare(page)
  await openBoard(page)
  await record(page, 'BPPB')
  await saved(page)
  await page.evaluate(() => void ((window as { failWrites?: boolean }).failWrites = true))
  // 저장하지 못한 판이 남아 있으면 슈를 바꾸지 않는다.
  await record(page, 'B')
  await expect(page.getByText('저장 안 됨', { exact: true })).toBeVisible()
  await pickScreen(page, screen, 'PPBBP')
  await checkResults(page)

  const start = button(page, '새 슈로 시작')
  await start.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: '저장하지 못해서' })).toBeVisible()
  await expect(start).toBeFocused()
})

test('휴대폰 글자 크기 200%: 영어 결과 확인이 옆으로 넘치지 않고, 닫기 버튼이 44px보다 좁아지지 않는다', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', '화면 크기를 직접 정하므로 한 번만 확인한다')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '200%')))
  const screen = await fakeScreenShare(page)
  await page.goto('/')
  await page.getByRole('radio', { name: 'English' }).check()
  await page.getByRole('button', { name: /Start$/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await button(page, 'Read from a screen').click()
  await screen.show('BPPB')
  await button(page, 'Choose screen').click()
  await nextStep(page)
  await button(page, 'Check results here').click()
  await expect(page.getByRole('heading', { name: 'Check the results' })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await nextStep(page)
  await button(page, 'Start automatic recording').click()
  await expect(page.getByText('Recording automatically', { exact: true })).toBeVisible()
  await screen.show('BPBB')
  await button(page, 'Check').click({ timeout: 15_000 })
  const close = page.getByRole('dialog').locator('.icon-button')
  await expect(close).toBeVisible()
  expect((await close.boundingBox())?.width).toBeGreaterThanOrEqual(44)
})
