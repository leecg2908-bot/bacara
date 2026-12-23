// 화면과 Worker 사이의 메시지. 프레임의 내용은 화면 쪽으로 되돌려 보내지 않는다.
import type { Snapshot } from './probeStats.ts'

export type ToWorker =
  | { type: 'start-stream'; readable: ReadableStream<VideoFrame>; hidden: boolean }
  | { type: 'start-bitmap'; hidden: boolean }
  | { type: 'bitmap'; bitmap: ImageBitmap }
  | { type: 'visibility'; hidden: boolean }

export type FromWorker =
  | { type: 'snapshot'; snapshot: Snapshot }
  /** 대체 방식에서 다음 장을 보내 달라는 요청 */
  | { type: 'grab' }
  | { type: 'ended' }
  | { type: 'error'; message: string }
