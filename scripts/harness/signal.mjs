// 줄 작업이 없는 워커의 훅을 재워 두고, 다른 워커가 작업을 끝내는 순간 깨운다. 주기적으로 확인하거나 파일을 감시하지 않는다.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 소켓 경로는 104자를 넘을 수 없어 작업판 폴더가 아니라 임시 폴더에 둔다. */
const room = (dir) => join(tmpdir(), `harness-${createHash('sha256').update(dir).digest('hex').slice(0, 10)}`)

/** 기다리기 시작한 뒤에 `check`를 한 번 부른다. 그 사이에 난 신호를 놓치지 않기 위해서다. */
export async function waitForWork(dir, worker, check, timeoutMs) {
  mkdirSync(room(dir), { recursive: true, mode: 0o700 })
  const path = join(room(dir), worker)
  rmSync(path, { force: true })
  const wake = Promise.withResolvers()
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.end()
    wake.resolve()
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(path, resolve))
  const timer = setTimeout(() => wake.reject(new Error('timeout')), timeoutMs)
  try {
    const found = check()
    if (found !== undefined) return found
    await wake.promise
    return check()
  } catch (error) {
    if (error.message === 'timeout') return undefined
    throw error
  } finally {
    clearTimeout(timer)
    server.close()
    rmSync(path, { force: true })
  }
}

/** 기다리는 훅을 모두 깨운다. 강제로 끝난 훅이 남긴 소켓은 지운다. 깨운 수를 돌려준다. */
export async function wakeAll(dir) {
  let waiting = []
  try {
    waiting = readdirSync(room(dir))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const woken = await Promise.all(
    waiting.map(
      (worker) =>
        new Promise((resolve) => {
          const path = join(room(dir), worker)
          const socket = connect(path)
          socket.once('connect', () => resolve(true)).once('error', () => {
            rmSync(path, { force: true })
            resolve(false)
          })
          socket.resume()
        }),
    ),
  )
  return woken.filter(Boolean).length
}
