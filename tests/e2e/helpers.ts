import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/** 첫 방문 안내를 확인하고 빈 기록판을 연다. */
export async function openBoard(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /시작하기$/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  // 저장되기 전에 다른 주소로 옮기면 안내가 다시 뜬다. 시험은 사람보다 훨씬 빨리 옮긴다.
  await expect.poll(() => page.evaluate(isWelcomeSaved)).toBe(true)
}

const isWelcomeSaved = () =>
  new Promise<boolean>((resolve, reject) => {
    const open = indexedDB.open('baccarat-scoreboard')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const request = open.result.transaction('settings').objectStore('settings').get('onboardingAcceptedAt')
      request.onsuccess = () => {
        open.result.close()
        resolve(request.result !== undefined)
      }
    }
  })

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** 화면 연결은 단계마다 다음 버튼의 자리가 같다. 사람보다 빨리 누르면 앱이 두 번 누른 것으로 보고 막으므로 띄운다. */
export const nextStep = (page: Page) => page.waitForTimeout(600)

const NAMES = { B: '뱅커', P: '플레이어', T: '타이' } as const

/** 'BPT'를 버튼으로 한 판씩 입력한다. */
export async function record(page: Page, text: string) {
  for (const letter of text) {
    await button(page, NAMES[letter as keyof typeof NAMES]).click()
  }
}

export const saved = (page: Page) => expect(page.getByText('저장됨', { exact: true })).toBeVisible()
export const roundCount = (page: Page, count: number) => expect(page.getByText(`${count}판`, { exact: true })).toBeVisible()

/** 나타나는 중인 반투명한 색을 검사하지 않도록 움직임이 끝난 뒤 axe를 돌린다. 계속 반복하는 점멸은 기다리지 않는다. */
export async function expectAccessible(page: Page) {
  await page.evaluate(() => {
    const finite = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    return Promise.allSettled(finite.map((animation) => animation.finished)).then(() => undefined)
  })
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations).toEqual([])
}

/** 마우스 없이 쓴다. Tab으로만 옮겨 가고, 도착한 곳에 초점 표시가 보이는지 확인한다. */
export function byKeyboard(page: Page) {
  const go = async (target: Locator) => {
    await expect(target).toBeVisible()
    for (let count = 0; count < 150; count += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) {
        const shown = await target.evaluate((element) =>
          // 카드 전체를 누르는 링크는 ::after에, 라디오는 감싼 label에 표시한다.
          [getComputedStyle(element), getComputedStyle(element, '::after'), getComputedStyle(element.parentElement!)].some(
            ({ outlineStyle, outlineWidth }) => outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2,
          ),
        )
        expect(shown, `초점 표시: ${await target.evaluate((element) => element.outerHTML.slice(0, 80))}`).toBe(true)
        return
      }
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab으로 닿지 않음: ${String(target)}`)
  }
  const press = async (target: Locator, key = 'Enter') => {
    await go(target)
    await page.keyboard.press(key)
  }
  return { go, press }
}

interface StoredShoe {
  status: string
  rounds: { id: string; winner: string; bankerPair: boolean; playerPair: boolean }[]
}

/** 앱을 거치지 않고 IndexedDB를 직접 읽는다. */
export function storedShoes(page: Page): Promise<StoredShoe[]> {
  return page.evaluate(
    () =>
      new Promise<StoredShoe[]>((resolve, reject) => {
        const open = indexedDB.open('baccarat-scoreboard')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const request = open.result.transaction('shoes').objectStore('shoes').getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            open.result.close()
            resolve(request.result as StoredShoe[])
          }
        }
      }),
  )
}

/** 저장된 판을 'BPT'처럼 적는다. */
export const letters = (shoe: StoredShoe | undefined) => shoe?.rounds.map((round) => ({ banker: 'B', player: 'P', tie: 'T' })[round.winner]).join('')

export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
  expect(scroll, '가로 넘침').toBeLessThanOrEqual(client)
}
