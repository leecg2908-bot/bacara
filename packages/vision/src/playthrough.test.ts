// 그린 로드 판을 한 판씩 늘려 가며 읽고 기록한다. 칸 판독부터 새 슈 시작까지 이어서 확인한다.
import type { Round } from '@scoreboard/core'
import { expect, it } from 'vitest'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readBoard } from './readBoard.ts'
import { createReconciler } from './reconcile.ts'
import { drawPanel, roundsOf } from './testing/drawPanel.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const FULL = { x: 0, y: 0, width: 1, height: 1 }
const FRAME_MS = 500

it('여러 슈를 이어서 보여 주면 확인 요청 없이 화면과 같은 순서로 기록한다', () => {
  const random = seeded(7)
  // 첫 결과 전의 타이, 여섯 칸을 넘어 꺾이는 줄, 무작위 두 슈
  const shoes = ['TTBPBBPPTBPB', 'PBBBBBBBBPPBBBBBBBP', ...[0, 1].map(() => toCode(randomShoe(random)).slice(0, 30))]
  const reconciler = createReconciler(profile)
  const recorded: string[] = []
  let ledger: Round[] = []
  let at = 0
  const watch = (code: string, frames: number) => {
    const board = readBoard(drawPanel(roundsOf(code), profile), FULL, profile)
    for (let frame = 0; frame < frames; frame += 1) {
      const action = reconciler.next(board, ledger, (at += FRAME_MS))
      expect(action.type, `${code || '빈 화면'}까지 보였을 때`).not.toBe('hold')
      if (action.type === 'append') ledger = [...ledger, ...action.rounds.map((round) => ({ ...round, id: `${at}`, source: 'auto' as const, recordedAt: at }))]
      if (action.type === 'new-shoe') {
        ledger = []
        reconciler.reset()
      }
    }
  }

  for (const shoe of shoes) {
    // 슈가 바뀌면 빈 화면이 몇 초 이어진다.
    watch('', 14)
    expect(ledger).toEqual([])
    for (let count = 1; count <= shoe.length; count += 1) watch(shoe.slice(0, count), 4)
    recorded.push(toCode(ledger.map((round) => round.winner)))
  }
  expect(recorded).toEqual(shoes)
})
