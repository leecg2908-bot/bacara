// 다음 작업을 정한다. 훅과 `cli.mjs next`가 함께 쓴다.
import { waitForWork } from './signal.mjs'

/** 줄 작업이 없으면 다른 워커가 끝낼 때까지 잔다. null은 남은 작업이 없다는 뜻이고, undefined는 시간이 다했다는 뜻이다. */
export async function assign(board, worker, waitMs) {
  const next = () => board.take(worker) ?? (board.isRunning() ? undefined : null)
  const deadline = Date.now() + waitMs
  let task = next()
  if (task === undefined) board.log('idle', { worker })
  while (task === undefined && Date.now() < deadline) task = await waitForWork(board.dir, worker, next, deadline - Date.now())
  if (!task) board.log('left', { worker, reason: task === null ? '남은 작업 없음' : '기다리는 시간 초과' })
  return task
}
