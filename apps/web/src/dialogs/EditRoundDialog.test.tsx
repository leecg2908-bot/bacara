// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { Locale, Round } from '@scoreboard/core'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices, roundsOf } from '../testing/fakeServices.ts'
import { EditRoundDialog } from './EditRoundDialog.tsx'

afterEach(cleanup)

/** 판마다 카드를 붙인다. undefined면 카드가 없는 판이다. */
const withCards = (text: string, ...cards: (number[] | undefined)[]): Round[] =>
  roundsOf(text).map((round, index) => ({ ...round, ...(cards[index] && { cards: cards[index] }) }))

function Opened({ rounds }: { rounds: readonly Round[] }) {
  const [id, setId] = useState(rounds[0]!.id)
  return <EditRoundDialog rounds={rounds} roundId={id} onSelect={setId} onClose={() => {}} />
}

function open(rounds: readonly Round[], locale: Locale = 'ko') {
  render(
    <ServicesContext value={fakeServices({ settings: { locale } }).services}>
      <Opened rounds={rounds} />
    </ServicesContext>,
  )
  return userEvent.setup()
}

const section = (name = '기록된 카드') => screen.queryByRole('region', { name })
const cardsIn = (element: HTMLElement) => within(element).getAllByRole('listitem').map((item) => item.textContent)
/** 낭독기가 읽는 차례대로 [쪽, 합, 카드...] */
const hands = (name?: string) =>
  within(section(name)!).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling!.textContent, ...cardsIn(term.parentElement!)])

describe('판 고치기 창의 카드', () => {
  it('카드가 없는 판에는 아무것도 더하지 않는다', () => {
    open(withCards('B'))
    expect(section()).toBeNull()
    expect(screen.getByRole('dialog').textContent).not.toContain('카드')
  })

  it('딜 순서로 적힌 카드를 플레이어와 뱅커로 나눠 합과 함께 보여 준다', () => {
    open(withCards('P', [4, 1, 5, 2]))
    expect(hands()).toEqual([['플레이어', '합 9', '4', '5'], ['뱅커', '합 3', 'A', '2']])
  })

  it('셋째 카드도 받은 쪽에 넣고, 0은 10·J·Q·K로 적는다', () => {
    open(withCards('P', [0, 0, 5, 3, 4, 6]))
    expect(hands()).toEqual([['플레이어', '합 9', '10·J·Q·K', '5', '4'], ['뱅커', '합 9', '10·J·Q·K', '3', '6']])
  })

  it('뱅커만 셋째 카드를 받은 판도 바르게 나눈다', () => {
    open(withCards('B', [3, 1, 4, 2, 5]))
    expect(hands()).toEqual([['플레이어', '합 7', '3', '4'], ['뱅커', '합 8', 'A', '2', '5']])
  })

  it.each([
    ['세 번째 카드를 받아야 하는데 없는 판', [0, 1, 5, 2]],
    ['내추럴인데 카드가 더 있는 판', [4, 1, 5, 2, 0]],
  ])('규칙에 맞지 않는 카드는 숨기지 않고 적힌 순서대로 보여 준다: %s', (_, cards) => {
    open(withCards('P', cards))
    const shown = section()!
    expect(shown.textContent).toContain('바카라 규칙에 맞지 않는 카드예요. 적힌 순서대로 보여 줘요.')
    expect(cardsIn(shown)).toEqual(cards.map((card) => ({ 0: '10·J·Q·K', 1: 'A' })[card] ?? String(card)))
    expect(within(shown).queryByRole('term')).toBeNull()
  })

  it('다른 판으로 옮기면 그 판의 카드로 바뀌고, 카드가 없는 판에서는 사라진다', async () => {
    const user = open(withCards('PBT', [4, 1, 5, 2], undefined, [8, 9, 0, 9]))
    const next = screen.getByRole('button', { name: '다음 판' })
    await user.click(next)
    expect(section()).toBeNull()
    await user.click(next)
    expect(hands()).toEqual([['플레이어', '합 8', '8', '10·J·Q·K'], ['뱅커', '합 8', '9', '9']])
    await user.click(screen.getByRole('button', { name: '이전 판' }))
    await user.click(screen.getByRole('button', { name: '이전 판' }))
    expect(hands()).toEqual([['플레이어', '합 9', '4', '5'], ['뱅커', '합 3', 'A', '2']])
  })

  it('카드가 하나라도 있는 슈에서만 창의 윗변을 고정한다', () => {
    const isSteady = () => screen.getByRole('dialog').querySelector('.round-move-steady') !== null
    open(withCards('PB'))
    expect(isSteady()).toBe(false)
    cleanup()
    open(withCards('PB', undefined, [4, 1, 5, 2]))
    expect(isSteady()).toBe(true)
  })

  it('앞에 판을 추가하는 창에는 카드를 보여 주지 않는다', async () => {
    const user = open(withCards('P', [4, 1, 5, 2]))
    await user.click(screen.getByRole('button', { name: '이 앞에 판 추가' }))
    expect(section()).toBeNull()
  })

  it.each([
    ['en', 'Recorded cards', [['Player', 'Total 8', '8', '10·J·Q·K'], ['Banker', 'Total 1', 'A', '10·J·Q·K']]],
    ['zh-Hans', '已记录的牌', [['闲', '合计 8', '8', '10/J/Q/K'], ['庄', '合计 1', 'A', '10/J/Q/K']]],
  ] as const)('%s로도 보여 준다', (locale, name, expected) => {
    open(withCards('P', [8, 1, 0, 0]), locale)
    expect(hands(name)).toEqual(expected)
  })
})
