// @vitest-environment jsdom
import { shoesToJson } from '@scoreboard/core'
import type { ShoeExportFile } from '@scoreboard/core'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ImportBackup } from './ImportBackup.tsx'

afterEach(cleanup)

const NEWER = '더 새로운 버전의 앱에서 만든 파일이에요. 앱을 업데이트한 뒤 다시 시도해 주세요.'
const INVALID = '이 앱에서 내보낸 JSON 파일이 아니거나 내용이 깨졌어요. 바뀐 기록은 없어요.'

/** 카드까지 적은 바른 백업. 고칠 곳만 바꿔 글로 돌려준다. */
function backup(change: (file: ShoeExportFile) => unknown = () => {}): string {
  const shoe = shoeOf('BP')
  const rounds = shoe.rounds.map((round) => ({ ...round, cards: [9, 0, 0, 7] }))
  const file = JSON.parse(shoesToJson([{ ...shoe, status: 'closed', rounds }])) as ShoeExportFile
  change(file)
  return JSON.stringify(file)
}
const drop = (value: object, key: string) => Reflect.deleteProperty(value, key)

async function pick(text: string) {
  const fake = fakeServices()
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ImportBackup shoes={[]} reason={null} />
      </ToastProvider>
    </ServicesContext>,
  )
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  await userEvent.setup().upload(input, new File([text], 'backup.json', { type: 'application/json' }))
  return fake
}

describe('가져올 수 없는 백업의 까닭', () => {
  it('바른 백업은 그대로 연다', async () => {
    await pick(backup())
    expect(await screen.findByText('새로 넣을 슈: 1개')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each<[string, (file: ShoeExportFile) => unknown]>([
    ['파일', (file) => Object.assign(file, { extra: 1 })],
    ['슈', ({ shoes }) => Object.assign(shoes[0]!, { extra: 1 })],
    ['판 목록', ({ shoes }) => Object.assign(shoes[0]!.rounds, { extra: 1 })],
    ['판', ({ shoes }) => Object.assign(shoes[0]!.rounds.rounds[1]!, { extra: 1 })],
  ])('버전이 같아도 %s에 이 앱이 모르는 키가 더 있으면 앱을 업데이트하라고 한다', async (_, change) => {
    const { currentShoes } = await pick(backup(change))
    expect((await screen.findByRole('alert')).textContent).toBe(NEWER)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(currentShoes()).toHaveLength(0)
  })

  it.each<[string, string]>([
    ['뒤가 잘린 파일', backup().slice(0, -20)],
    ['슈의 키가 빠짐', backup(({ shoes }) => drop(shoes[0]!, 'startedAt'))],
    ['판의 키 이름이 깨짐', backup(({ shoes }) => {
      const round = shoes[0]!.rounds.rounds[0]!
      drop(round, 'w')
      Object.assign(round, { x: 'B' })
    })],
    ['결과 값이 깨짐', backup(({ shoes }) => Object.assign(shoes[0]!.rounds.rounds[0]!, { w: 'X' }))],
    ['카드 값이 깨짐', backup(({ shoes }) => Object.assign(shoes[0]!.rounds.rounds[0]!, { c: [9, 0, 0, 70] }))],
    ['같은 판이 두 번 있음', backup(({ shoes }) => shoes[0]!.rounds.rounds.push(shoes[0]!.rounds.rounds[0]!))],
  ])('%s: 업데이트로 풀리지 않으므로 깨졌다고 한다', async (_, text) => {
    const { currentShoes } = await pick(text)
    expect((await screen.findByRole('alert')).textContent).toBe(INVALID)
    expect(currentShoes()).toHaveLength(0)
  })
})
