// @vitest-environment jsdom
import { winnersOf } from '@scoreboard/vision/testing'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { CandidateList } from './CandidateList.tsx'

afterEach(cleanup)

function show(codes: string[]) {
  const chosen: number[] = []
  const candidates = codes.map(winnersOf)
  function Harness() {
    const [value, setValue] = useState<number | null>(null)
    return (
      <CandidateList
        candidates={candidates}
        value={value}
        onChange={(index) => {
          chosen.push(index)
          setValue(index)
        }}
      />
    )
  }
  render(
    <ServicesContext value={fakeServices().services}>
      <Harness />
    </ServicesContext>,
  )
  return { chosen, user: userEvent.setup() }
}

it('처음에는 아무것도 고르지 않은 채로 두고, 고르면 그 위치를 알린다', async () => {
  const { chosen, user } = show(['BPTB', 'BTPB'])
  const options = within(screen.getByRole('group', { name: '맞는 순서를 골라 주세요' })).getAllByRole('radio') as HTMLInputElement[]
  expect(options.map((option) => option.checked)).toEqual([false, false])
  await user.click(options[1]!)
  expect(chosen).toEqual([1])
  expect(options.map((option) => option.checked)).toEqual([false, true])
})

it('서로 다른 판과 그 앞뒤 한 판만 보여 주고 다른 판을 표시한다', () => {
  //     1234567890
  show(['BBBBBPTBBB', 'BBBBBTPBBB'])
  const [first, second] = screen.getAllByRole('img')
  expect(first?.getAttribute('aria-label')).toBe('5판 뱅커, 6판 플레이어, 7판 타이, 8판 뱅커')
  expect(second?.getAttribute('aria-label')).toBe('5판 뱅커, 6판 타이, 7판 플레이어, 8판 뱅커')
  expect(first?.querySelectorAll('[data-differs]')).toHaveLength(2)
})

it('멀리 떨어진 곳이 다르면 나눠서 보여 준다', () => {
  show(['BTBBBBBBBBBPTB', 'BBTBBBBBBBBTPB'])
  const first = screen.getAllByRole('radio')[0]!.closest('label')!
  expect(within(first).getAllByRole('img').map((beads) => beads.getAttribute('aria-label'))).toEqual([
    '1판 뱅커, 2판 타이, 3판 뱅커, 4판 뱅커',
    '11판 뱅커, 12판 플레이어, 13판 타이, 14판 뱅커',
  ])
})

it('판 수가 다르면 없는 판을 없음으로 읽어 준다', () => {
  show(['BP', 'BPT'])
  expect(screen.getAllByRole('img')[0]?.getAttribute('aria-label')).toBe('2판 플레이어, 3판 없음')
})
