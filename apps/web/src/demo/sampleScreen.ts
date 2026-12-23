// 데모 전용. 로드 판을 그려 화면 공유처럼 내보낸다. 실제 라이브 화면은 쓰지 않는다.
import { SCREEN_PROFILES, readBoard } from '@scoreboard/vision'
import type { BoardSnapshot, Region } from '@scoreboard/vision'
import { drawPanel, placeInScreen, roundsOf } from '@scoreboard/vision/testing'

export interface SampleScreen {
  preview: MediaStream
  sourceSize: { width: number; height: number }
  region: Region
  /** 이 화면을 실제 판독기로 읽은 값 */
  board: BoardSnapshot
}

const SIZE = { width: 1280, height: 720 }

export function sampleScreen(code: string): SampleScreen {
  const profile = SCREEN_PROFILES[0]
  if (!profile) throw new Error('화면 프로필이 없습니다.')
  const { frame, region } = placeInScreen(drawPanel(roundsOf(code), profile), SIZE, { x: 344, y: 480 })
  const canvas = Object.assign(document.createElement('canvas'), SIZE)
  const context = canvas.getContext('2d')
  const image = new ImageData(new Uint8ClampedArray(frame.data), SIZE.width, SIZE.height)
  // 멈춘 그림은 장면이 나오지 않으므로 계속 다시 그린다.
  const paint = () => context?.putImageData(image, 0, 0)
  paint()
  setInterval(paint, 500)
  return { preview: canvas.captureStream(), sourceSize: SIZE, region, board: readBoard(frame, region, profile) }
}
