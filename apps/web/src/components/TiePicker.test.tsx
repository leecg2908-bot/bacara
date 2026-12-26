// @vitest-environment jsdom
import { completeTies, type TiePlan, type TieSpot } from '@scoreboard/vision'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { TiePicker } from './TiePicker.tsx'

afterEach(cleanup)

const first = (extra: Partial<TieSpot> = {}): TieSpot[] => [0, 1].map((after) => ({ after, col: 0, row: 0, winner: 'banker', known: 0, ...extra }))
const second: TieSpot = { after: 2, col: 1, row: 0, winner: 'player', known: 1 }

/** 둘째 칸의 타이를 남은 만큼 늘린 뒤의 순서. 끝까지 정하지 못하면 null이다. */
async function putAllOnSecond(plan: TiePlan) {
  let ties = plan.spots.map((spot) => spot.known)
  function Harness() {
    const [value, setValue] = useState(ties)
    ties = value
    return <TiePicker plan={plan} ties={value} onChange={(index, count) => setValue(value.with(index, count))} />
  }
  render(
    <ServicesContext value={fakeServices().services}>
      <Harness />
    </ServicesContext>,
  )
  const more = screen.getAllByRole('button', { name: /타이 늘리기$/ }).at(-1)!
  for (let count = second.known; count < plan.total; count += 1) await userEvent.click(more)
  return completeTies(plan, ties)
}

describe('타이의 자리 정하기', () => {
  it('첫 칸이 초록 기운만 있으면 타이를 놓지 않고도 끝낼 수 있다', async () => {
    const plan: TiePlan = { rounds: ['banker', 'player'], total: 2, spots: [...first({ isFaint: true }), second] }
    expect(await putAllOnSecond(plan)).toEqual(['banker', 'player', 'tie', 'tie'])
    expect(screen.getByText('타이의 자리를 모두 정했어요.')).toBeTruthy()
  })

  it('첫 칸에 타이가 표시돼 있으면 첫 칸의 몫을 남겨 둔다', async () => {
    const plan: TiePlan = { rounds: ['banker', 'player'], total: 2, spots: [...first(), second] }
    expect(await putAllOnSecond(plan)).toBeNull()
    expect(screen.getByText('첫 칸의 타이가 첫 결과의 앞인지 다음인지 정해 주세요.')).toBeTruthy()
  })
})
