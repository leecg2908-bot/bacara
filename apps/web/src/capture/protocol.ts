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
  /** 공유한 화면의 크기. 안드로이드에서 우리 앱만 찍힌 장면으로는 알 수 없어 null */
  sourceSize: { width: number; height: number } | null
  /** keepsFrame일 때만 확인한다. */
  isBlack: boolean
  /** 영역이 없거나, 화면이 오지 않거나, 우리 창이 로드 판을 가리면 null */
  board: BoardSnapshot | null
  /** 우리 앱이나 떠 있는 창이 로드 판을 가렸다. 안드로이드에만 있다. */
  isCovered: boolean
  turn: number
}

/** 화면에서 찾은 로드 판 */
export interface FoundPanel {
  region: Region
  /** 찾은 장면의 크기. 답을 기다리는 사이에 화면 크기가 바뀔 수 있다. */
  sourceSize: { width: number; height: number }
}

export type ToWorker =
  | { type: 'stream'; readable: ReadableStream<VideoFrame> }
  /** 대체 방식. grab을 받을 때마다 bitmap을 하나씩 보낸다. */
  | { type: 'pictures' }
  | { type: 'bitmap'; bitmap: ImageBitmap }
  /** 안드로이드 앱. 장면은 Worker가 앱에서 직접 받고, 영역을 맞추는 동안 preview에 그린다. */
  | { type: 'native'; preview: OffscreenCanvas }
  | { type: 'read'; target: ReadTarget }
  | { type: 'locate'; id: number; profileId: string; near?: Region }
  /** 창을 최소화하는 등 브라우저가 영상을 보내지 않는 동안 */
  | { type: 'muted'; muted: boolean }

export type FromWorker =
  | { type: 'reading'; reading: ScreenReading }
  | { type: 'located'; id: number; found: FoundPanel | null }
  | { type: 'grab' }
  | { type: 'ended' }
  | { type: 'error' }
