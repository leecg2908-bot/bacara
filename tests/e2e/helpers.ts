import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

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

const NAMES = { B: '뱅커', P: '플레이어', T: '타이' } as const

/** 'BPT'를 버튼으로 한 판씩 입력한다. */
export async function record(page: Page, text: string) {
  for (const letter of text) {
    await page.getByRole('button', { name: NAMES[letter as keyof typeof NAMES], exact: true }).click()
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
