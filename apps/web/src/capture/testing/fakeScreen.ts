// 테스트 전용. 화면 공유와 Worker 대신 읽은 값을 직접 넣는다.
import { SCREEN_PROFILES } from '@scoreboard/vision'
import type { BoardSnapshot, FrameEndReason, Region } from '@scoreboard/vision'
import { look, winnersOf } from '@scoreboard/vision/testing'
import type { OpenScreen, ReadTarget, ScreenEvents } from '../screenReader.ts'

const profile = SCREEN_PROFILES[0]
if (!profile) throw new Error('화면 프로필이 없습니다.')
export const PROFILE_ID = profile.id
export const LOCATED: Region = { x: 0.25, y: 0.7, width: 0.4, height: 0.2 }

/** 'BPT'의 판이 모두 보이는, 오류 없이 읽은 화면 */
export const boardOf = (code: string): BoardSnapshot => look(winnersOf(code), profile)

/** 떠 있는 창이 지금 읽는 자리를 덮은 장면 */
export const COVERED: unique symbol = Symbol('covered')

type Seen = BoardSnapshot | null | typeof COVERED
/** 장면 하나에서 읽은 값. 자리마다 다른 것이 보이는 화면은 함수로 준다. null이면 아무것도 읽히지 않는다. */
export type Shown = Seen | ((region: Region) => Seen)

export interface FakeScreen {
  size: { width: number; height: number }
  /** 화면에서 로드 판을 찾은 결과. 답이 늦게 오는 화면은 Promise로, 판이 여럿인 화면은 함수로 준다. */
  located: Region | null | Promise<Region | null> | ((near: Region | undefined) => Region | null)
  /** 다음 선택을 이 오류로 거절한다. */
  refuse: DOMException | null
  opened: number
  stopped: number
  /** 찾기를 부른 횟수 */
  searches: number
  /** 마지막 찾기에서 가까운 것을 고르는 기준으로 준 자리 */
  near: Region | undefined
  target(): ReadTarget
  open: OpenScreen
  frame(shown: Shown, isBlack?: boolean): void
  /** 우리 앱이 화면을 다 가린 장면 */
  cover(): void
  end(reason: FrameEndReason): void
}

export function createFakeScreen(): FakeScreen {
  let events: ScreenEvents | null = null
  let target: ReadTarget = { profileId: '', region: null, keepsFrame: true, turn: 0 }
  const screen: FakeScreen = {
    size: { width: 1600, height: 900 },
    located: LOCATED,
    refuse: null,
    opened: 0,
    stopped: 0,
    searches: 0,
    near: undefined,
    target: () => target,
    open: async (next) => {
      screen.opened += 1
      const refusal = screen.refuse
      if (refusal) {
        screen.refuse = null
        throw refusal
      }
      events = next
      return {
        preview: { id: `stream-${screen.opened}` } as MediaStream,
        read: (wanted) => {
          target = wanted
        },
        locate: async (_, near) => {
          screen.searches += 1
          screen.near = near
          const region = await (typeof screen.located === 'function' ? screen.located(near) : screen.located)
          return region && { region, sourceSize: screen.size }
        },
        stop: () => {
          screen.stopped += 1
        },
      }
    },
    frame(shown, isBlack = false) {
      const { region, turn } = target
      const seen = typeof shown === 'function' ? region && shown(region) : shown
      const isCovered = seen === COVERED
      events?.onReading({ sourceSize: screen.size, isBlack, isCovered, board: region && !isCovered ? seen : null, turn })
    },
    cover: () => events?.onReading({ sourceSize: null, isBlack: false, isCovered: true, board: null, turn: target.turn }),
    end: (reason: FrameEndReason) => events?.onEnd(reason),
  }
  return screen
}
