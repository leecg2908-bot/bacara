// 화면과 Worker 사이의 약속. 화소는 Worker 밖으로 내보내지 않는다.
import type { BoardSnapshot, Region } from '@scoreboard/vision'

export interface ReadTarget {
  profileId: string
  /** 없으면 화면 크기와 검은 화면인지만 알린다. */
  region: Region | null
  /** 영역을 맞추는 동안에는 마지막 장면을 하나 남겨 두고, 영역이 바뀌면 바로 다시 읽는다. */
  keepsFrame: boolean
  /** read()를 부를 때마다 올라가는 번호. 영역을 바꾸기 전에 읽은 값을 가려낸다. */
  turn: number
}

export interface ScreenReading {
  sourceSize: { width: number; height: number }
  /** keepsFrame일 때만 확인한다. */
  isBlack: boolean
  /** 영역이 없거나 화면이 오지 않으면 null */
  board: BoardSnapshot | null
  turn: number
}

export type ToWorker =
  | { type: 'stream'; readable: ReadableStream<VideoFrame> }
  /** 대체 방식. grab을 받을 때마다 bitmap을 하나씩 보낸다. */
  | { type: 'pictures' }
  | { type: 'bitmap'; bitmap: ImageBitmap }
  | { type: 'read'; target: ReadTarget }
  | { type: 'locate'; id: number; profileId: string; near?: Region }
  /** 창을 최소화하는 등 브라우저가 영상을 보내지 않는 동안 */
  | { type: 'muted'; muted: boolean }

export type FromWorker =
  | { type: 'reading'; reading: ScreenReading }
  | { type: 'located'; id: number; region: Region | null }
  | { type: 'grab' }
  | { type: 'ended' }
  | { type: 'error' }
