import { describe, expect, it } from 'vitest'
import { buildHandQuestions, RANKS, DECISIONS_ENDPOINT, gateRecognition, parseHandAnswers, rankValue, type HandRecognition } from './decisionProtocol.ts'

const choice = (value: string, confidence = 0.995) => ({ choice: value, probabilities: {}, confidence })
const noul = (value: boolean, confidence = 0.995) => ({ type: 'noul', noul: value ? 0.99 : 0.01, confidence })

function answers(overrides: Record<string, unknown> = {}) {
  return {
    answers: {
      player_card_1: choice('four'),
      player_card_2: choice('five'),
      banker_card_1: choice('ace'),
      banker_card_2: choice('two'),
      player_third: noul(false),
      banker_third: noul(false),
      player_card_3: choice('king', 0.2),
      banker_card_3: choice('king', 0.2),
      declared_winner: choice('player'),
      player_pair: noul(false),
      banker_pair: noul(false),
      new_shoe: noul(false),
      ...overrides,
    },
  }
}

describe('rankValue', () => {
  it('랭크를 바카라 값으로 바꾼다', () => {
    expect(rankValue('ace')).toBe(1)
    expect(rankValue('nine')).toBe(9)
    for (const rank of ['ten', 'jack', 'queen', 'king']) expect(rankValue(rank)).toBe(0)
    expect(rankValue('joker')).toBeNull()
    expect(rankValue('toString')).toBeNull()
  })
})

describe('buildHandQuestions', () => {
  it('확정된 12개 질문이고 id가 겹치지 않는다', () => {
    const questions = buildHandQuestions()
    expect(Object.keys(questions)).toHaveLength(12)
    expect(questions.player_card_1).toMatchObject({ type: 'choice' })
    expect(Object.keys((questions.player_card_1 as { criteria: object }).criteria)).toEqual([...RANKS])
    expect(questions.new_shoe).toMatchObject({ type: 'noul' })
    expect(questions.new_shoe).not.toHaveProperty('criteria')
  })
  it('엔드포인트에 프로젝트를 인코딩해 넣는다', () => {
    expect(DECISIONS_ENDPOINT('my proj')).toBe('https://aiplatform.googleapis.com/v1beta1/projects/my%20proj/locations/global/decisions')
  })
})

describe('parseHandAnswers', () => {
  it('내추럴 4장을 읽고 신뢰도 최솟값은 쓰인 답만 센다', () => {
    const result = parseHandAnswers(answers())
    expect(result).toMatchObject({ cards: [4, 1, 5, 2], winner: 'player', declaredWinner: 'player', consistent: true, minConfidence: 0.995 })
  })
  it('세 번째 카드가 있으면 포함한다', () => {
    const result = parseHandAnswers(
      answers({
        player_card_1: choice('ace'), player_card_2: choice('two'), banker_card_1: choice('three'), banker_card_2: choice('four'),
        player_third: noul(true), player_card_3: choice('six'), declared_winner: choice('player'),
      }),
    )
    expect(result?.cards).toEqual([1, 3, 2, 4, 6])
  })
  it('룰에 어긋나는 카드 구성은 null이다', () => {
    expect(parseHandAnswers(answers({ player_third: noul(true), player_card_3: choice('two') }))).toBeNull()
  })
  it('5장 패에서 플레이어와 뱅커의 세 번째 카드 여부가 뒤바뀌면 null이다', () => {
    // 플레이어 합 5(드로우 필수), 뱅커 합 7(스탠드)인데 뱅커만 3번째 카드를 뽑았다고 답한 경우
    expect(
      parseHandAnswers(
        answers({
          player_card_1: choice('two'),
          player_card_2: choice('three'),
          banker_card_1: choice('three'),
          banker_card_2: choice('four'),
          player_third: noul(false),
          banker_third: noul(true),
          banker_card_3: choice('six'),
          declared_winner: choice('banker'),
        }),
      ),
    ).toBeNull()
    // 플레이어 합 6(스탠드), 뱅커 합 4(드로우 필수)인데 플레이어만 3번째 카드를 뽑았다고 답한 경우
    expect(
      parseHandAnswers(
        answers({
          player_card_1: choice('three'),
          player_card_2: choice('three'),
          player_pair: noul(true),
          banker_card_1: choice('two'),
          banker_card_2: choice('two'),
          banker_pair: noul(true),
          player_third: noul(true),
          player_card_3: choice('five'),
          banker_third: noul(false),
          declared_winner: choice('banker'),
        }),
      ),
    ).toBeNull()
  })
  it('누락·잘못된 형식은 null이다', () => {
    expect(parseHandAnswers(null)).toBeNull()
    expect(parseHandAnswers({ answers: {} })).toBeNull()
    expect(parseHandAnswers(answers({ player_card_1: choice('joker') }))).toBeNull()
    expect(parseHandAnswers(answers({ declared_winner: choice('draw') }))).toBeNull()
    expect(parseHandAnswers(answers({ player_pair: { noul: 'yes', confidence: 1 } }))).toBeNull()
    expect(parseHandAnswers(answers({ player_pair: { noul: true, confidence: 1 } }))).toBeNull()
    expect(parseHandAnswers(answers({ player_pair: { noul: 1.5, confidence: 1 } }))).toBeNull()
    expect(parseHandAnswers(answers({ new_shoe: { noul: 0.1, confidence: 2 } }))).toBeNull()
  })
  it('선언 승자가 룰 계산과 다르면 일치하지 않음으로 표시한다', () => {
    expect(parseHandAnswers(answers({ declared_winner: choice('banker') }))).toMatchObject({ winner: 'player', consistent: false })
  })
  it('첫 두 장의 랭크 일치 여부와 페어 답이 어긋나면 일치하지 않음으로 표시한다', () => {
    expect(parseHandAnswers(answers({ player_pair: noul(true) }))).toMatchObject({ consistent: false })
    expect(parseHandAnswers(answers({ banker_card_1: choice('king'), banker_card_2: choice('king'), banker_pair: noul(false) }))).toMatchObject({
      consistent: false,
    })
    // 값은 둘 다 0이지만 10과 K는 페어가 아니다.
    expect(parseHandAnswers(answers({ banker_card_1: choice('ten'), banker_card_2: choice('king'), banker_pair: noul(false) }))).toMatchObject({
      consistent: true,
    })
    expect(parseHandAnswers(answers({ banker_card_1: choice('ten'), banker_card_2: choice('king'), banker_pair: noul(true) }))).toMatchObject({
      consistent: false,
    })
  })
})

describe('gateRecognition', () => {
  const base: HandRecognition = {
    cards: [4, 1, 5, 2], winner: 'player', declaredWinner: 'player', playerPair: false, bankerPair: false, newShoe: false,
    minConfidence: 0.995, consistent: true,
  }
  it('0.99 이상이고 일치하면 수용', () => {
    expect(gateRecognition(base)).toBe('accept')
    expect(gateRecognition({ ...base, minConfidence: 0.99 })).toBe('accept')
  })
  it('새 슈 장면이 감지되면 신뢰도가 높아도 사람에게 묻는다', () => {
    expect(gateRecognition({ ...base, newShoe: true })).toBe('ask')
  })
  it('0.90~0.99는 묻는다', () => {
    expect(gateRecognition({ ...base, minConfidence: 0.95 })).toBe('ask')
    expect(gateRecognition({ ...base, minConfidence: 0.9 })).toBe('ask')
  })
  it('불일치는 묻는다', () => {
    expect(gateRecognition({ ...base, consistent: false })).toBe('ask')
  })
  it('0.90 미만은 거절한다', () => {
    expect(gateRecognition({ ...base, minConfidence: 0.89 })).toBe('reject')
    expect(gateRecognition({ ...base, minConfidence: 0.5, consistent: false })).toBe('reject')
  })
})
