// 화면 공유로 받은 것처럼 그린 로드 판을 한 판씩 늘려 가며 읽고 기록한다. 칸 판독부터 새 슈 시작까지 이어서 확인한다.
import type { Round } from '@scoreboard/core'
import { expect, it } from 'vitest'
import { evolutionSpeedMobile as profile } from './profiles/evolutionSpeedMobile.ts'
import { readBoard } from './readBoard.ts'
import { createReconciler } from './reconcile.ts'
import { drawPanel, placeInScreen, roundsOf, smearColor } from './testing/drawPanel.ts'
import { randomShoe, seeded, toCode } from './testing/random.ts'

const FRAME_MS = 500

function see(code: string) {
  const panel = drawPanel(roundsOf(code), profile)
  const { frame, region } = placeInScreen(panel, { width: panel.width + 2, height: panel.height + 2 }, { x: 0, y: 1 })
  return readBoard(smearColor(frame), region, profile)
}

it('여러 슈를 이어서 보여 주면 확인 요청 없이 화면과 같은 순서로 기록한다', () => {
  const random = seeded(7)
  // 첫 결과 전에 페어와 함께 나온 타이, 여섯 칸을 넘어 꺾이는 줄, 무작위 두 슈
  const shoes = ['TbTBPBBPPTBPB', 'PBBBBBBBBPPBBBBBBBP', ...[0, 1].map(() => toCode(randomShoe(random)).slice(0, 30))]
  const reconciler = createReconciler(profile)
  const recorded: string[] = []
  let ledger: Round[] = []
  let at = 0
  const watch = (code: string, frames: number) => {
    const board = see(code)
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
    const rounds = shoe.match(/[BPT][bp]*/g) ?? []
    // 세 장을 읽어 추가하고, 다시 세 장을 읽어 확인한다.
    for (const index of rounds.keys()) watch(rounds.slice(0, index + 1).join(''), 7)
    recorded.push(toCode(ledger.map((round) => round.winner)))
  }
  expect(recorded).toEqual(shoes.map((shoe) => shoe.replaceAll(/[pb]/g, '')))
}, 60_000)
