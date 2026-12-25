// 남은 카드 구성에서 다음 판의 뱅커/플레이어/타이 확률을 조합 전수 열거로 정확히 계산한다.
import { bankerDrawsThird } from './handCards.ts'

export interface Probability {
  banker: number
  player: number
  tie: number
}

/**
 * counts[v] = 값 v(0~9)인 남은 카드 수. 길이 10, 각각 0 이상의 정수, 합 6 이상이어야 한다.
 * 입력 배열은 바꾸지 않는다.
 */
export function exactOdds(counts: readonly number[]): Probability {
  if (counts.length !== 10 || !counts.every((count) => Number.isInteger(count) && count >= 0)) {
    throw new RangeError('counts must be ten non-negative integers')
  }
  const work = [...counts]
  const total = work.reduce((sum, count) => sum + count, 0)
  if (total < 6) throw new RangeError('at least six cards are needed to deal a round')

  let banker = 0
  let player = 0
  let tie = 0
  const settle = (weight: number, playerTotal: number, bankerTotal: number): void => {
    if (playerTotal > bankerTotal) player += weight
    else if (bankerTotal > playerTotal) banker += weight
    else tie += weight
  }

  for (let p1 = 0; p1 < 10; p1 += 1) {
    if (work[p1]! === 0) continue
    const w1 = work[p1]! / total
    work[p1]! -= 1
    for (let b1 = 0; b1 < 10; b1 += 1) {
      if (work[b1]! === 0) continue
      const w2 = work[b1]! / (total - 1)
      work[b1]! -= 1
      for (let p2 = 0; p2 < 10; p2 += 1) {
        if (work[p2]! === 0) continue
        const w3 = work[p2]! / (total - 2)
        work[p2]! -= 1
        for (let b2 = 0; b2 < 10; b2 += 1) {
          if (work[b2]! === 0) continue
          const w4 = work[b2]! / (total - 3)
          work[b2]! -= 1
          const weight = w1 * w2 * w3 * w4
          const playerTotal = (p1 + p2) % 10
          const bankerTotal = (b1 + b2) % 10
          if (playerTotal >= 8 || bankerTotal >= 8) {
            settle(weight, playerTotal, bankerTotal)
          } else if (playerTotal <= 5) {
            for (let third = 0; third < 10; third += 1) {
              if (work[third]! === 0) continue
              const w5 = weight * (work[third]! / (total - 4))
              work[third]! -= 1
              const finalPlayer = (playerTotal + third) % 10
              if (bankerDrawsThird(bankerTotal, third)) {
                for (let fourth = 0; fourth < 10; fourth += 1) {
                  if (work[fourth]! === 0) continue
                  settle(w5 * (work[fourth]! / (total - 5)), finalPlayer, (bankerTotal + fourth) % 10)
                }
              } else {
                settle(w5, finalPlayer, bankerTotal)
              }
              work[third]! += 1
            }
          } else if (bankerTotal <= 5) {
            for (let third = 0; third < 10; third += 1) {
              if (work[third]! === 0) continue
              settle(weight * (work[third]! / (total - 4)), playerTotal, (bankerTotal + third) % 10)
            }
          } else {
            settle(weight, playerTotal, bankerTotal)
          }
          work[b2]! += 1
        }
        work[p2]! += 1
      }
      work[b1]! += 1
    }
    work[p1]! += 1
  }
  return { banker, player, tie }
}
