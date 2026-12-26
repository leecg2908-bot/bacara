// 줄 작업이 없는 워커의 훅을 재워 두고, 다른 워커가 작업을 끝내는 순간 깨운다. 주기적으로 확인하거나 파일을 감시하지 않는다.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 소켓 경로는 104자를 넘을 수 없어 임시 폴더에 두고, 작업판 폴더에는 그 소켓을 가리키는 링크를 둔다.
 * 임시 폴더는 TMPDIR에 따라 훅과 명령이 다를 수 있어, 깨우는 쪽은 링크만 보고 찾는다.
 */
const room = (dir) => join(dir, 'waiting')

/** 기다리기 시작한 뒤에 `check`를 한 번 부른다. 그 사이에 난 신호를 놓치지 않기 위해서다. */
export async function waitForWork(dir, worker, check, timeoutMs) {
  // 기다릴 때마다 이름이 달라야 한다. 이름을 다시 쓰면 죽은 소켓을 치우던 쪽이 방금 새로 연 소켓을 지운다.
  const name = `${worker}-${randomUUID().slice(0, 8)}`
  const path = join(tmpdir(), `harness-${name}`)
  const link = join(room(dir), name)
  mkdirSync(room(dir), { recursive: true })
  const wake = Promise.withResolvers()
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.end()
    wake.resolve()
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(path, resolve))
  const timer = setTimeout(() => wake.reject(new Error('timeout')), timeoutMs)
  try {
    symlinkSync(path, link)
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
    rmSync(link, { force: true })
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
  const woken = await Promise.all(waiting.map((name) => ring(join(room(dir), name))))
  return woken.filter(Boolean).length
}

function ring(link) {
  let path
  try {
    path = readlinkSync(link)
  } catch {
    // 방금 스스로 깼다.
    return false
  }
  return new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => resolve(true)).once('error', ({ code }) => {
      if (code === 'ECONNREFUSED' || code === 'ENOENT') for (const file of [link, path]) rmSync(file, { force: true })
      resolve(false)
    })
    socket.resume()
  })
}
