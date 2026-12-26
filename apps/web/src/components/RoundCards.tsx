import { useId } from 'react'
import { readHand } from '@scoreboard/core'
import { useI18n } from '../i18n/useI18n.ts'
import './roundCards.css'

/** 보여 주기만 한다. 가져온 파일의 카드는 장수와 값만 검사하므로 규칙에 맞지 않을 수 있다. */
export function RoundCards({ title, cards }: { title: string; cards: readonly number[] }) {
  const { t, format } = useI18n()
  const id = useId()
  const words = t.board.edit.cards
  const hand = readHand(cards)
  const list = (values: readonly number[]) => (
    <ol className="round-cards-list">
      {values.map((value, index) => (
        <li key={index}>{value === 0 ? words.ten : value === 1 ? words.ace : value}</li>
      ))}
    </ol>
  )
  return (
    <section className="round-cards" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {hand ? (
        <dl>
          <div>
            <dt>{t.common.winner.player}</dt>
            <dd>{format(words.total, { total: hand.playerTotal })}</dd>
            <dd>{list(hand.playerCards)}</dd>
          </div>
          <div>
            <dt>{t.common.winner.banker}</dt>
            <dd>{format(words.total, { total: hand.bankerTotal })}</dd>
            <dd>{list(hand.bankerCards)}</dd>
          </div>
        </dl>
      ) : (
        <>
          <p>{words.invalid}</p>
          {list(cards)}
        </>
      )}
    </section>
  )
}
