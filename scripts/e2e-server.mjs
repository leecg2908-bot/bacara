// E2E용 서버: 앱 빌드 + Pages Functions + 빈 로컬 D1 + 로그인 코드를 받는 메일함.
// 모두 이 컴퓨터 안에서만 돌고, 데이터는 .wrangler/e2e에 두며 시작할 때마다 새로 만든다.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const work = join(root, '.wrangler/e2e')
const dist = join(work, 'dist')
const state = join(work, 'state')
const port = Number(process.env.E2E_SERVER_PORT ?? 4174)
const mailboxPort = port + 1

const start = (command, args) =>
  spawn(command, args, {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, CI: '1', VITE_ENABLE_CAPTURE: process.env.VITE_ENABLE_CAPTURE ?? 'true' },
  })
const run = (command, args) =>
  new Promise((done, fail) => {
    start(command, args).on('error', fail).on('close', (code) => (code === 0 ? done() : fail(new Error(`${command} ${args[0]}: ${code}`))))
  })

rmSync(work, { recursive: true, force: true })
await Promise.all([
  run('npm', ['run', 'build', '--workspace', '@scoreboard/web', '--', '--outDir', dist, '--emptyOutDir']),
  run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]),
])

/** 주소마다 마지막 코드 하나 */
const codes = new Map()
const mailbox = createServer(async (request, response) => {
  if (request.method === 'POST') {
    let body = ''
    for await (const chunk of request) body += chunk
    const { to, code } = JSON.parse(body)
    codes.set(to, code)
    return response.writeHead(204).end()
  }
  const code = codes.get(new URL(request.url, 'http://localhost').searchParams.get('to'))
  response.writeHead(code ? 200 : 404).end(code)
})
await new Promise((done) => mailbox.listen(mailboxPort, '127.0.0.1', done))

const server = start('npx', [
  'wrangler', 'pages', 'dev', dist,
  '--ip', '127.0.0.1',
  '--port', String(port),
  '--persist-to', state,
  '--binding', `AUTH_SECRET=${randomBytes(32).toString('hex')}`, `DEV_MAILBOX_URL=http://127.0.0.1:${mailboxPort}/`,
])
const stop = () => {
  mailbox.close()
  server.kill('SIGTERM')
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
server.on('close', (code) => process.exit(code ?? 0))
