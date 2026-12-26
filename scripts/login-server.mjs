// 로그인과 동기화까지 되는 로컬 서버: 앱 빌드 + Pages Functions + 로컬 D1.
// 데이터는 .wrangler/local에 두며 다시 켜도 남는다. 시험용 서버(e2e-server.mjs)는 켤 때마다 지운다.
// .dev.vars에 RESEND_API_KEY와 EMAIL_FROM이 있으면 코드를 메일로 보내고, 없으면 코드 페이지에 보여 준다.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { createMailbox } from './lib/login-mailbox.mjs'

const root = join(import.meta.dirname, '..')
const work = join(root, '.wrangler/local')
const dist = join(work, 'dist')
const state = join(work, 'state')
const secretFile = join(work, 'auth-secret')
const port = Number(process.env.LOGIN_SERVER_PORT ?? 8788)
const mailboxUrl = `http://localhost:${port + 1}/`

const start = (command, args) => spawn(command, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: '1' } })
const run = (command, args) =>
  new Promise((done, fail) => {
    start(command, args).on('error', fail).on('close', (code) => (code === 0 ? done() : fail(new Error(`${command} ${args[0]}: ${code}`))))
  })

mkdirSync(work, { recursive: true })
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 })
await Promise.all([
  run('npm', ['run', 'build', '--workspace', '@scoreboard/web', '--', '--outDir', dist, '--emptyOutDir']),
  run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]),
])

const varsFile = join(root, '.dev.vars')
const { RESEND_API_KEY, EMAIL_FROM } = existsSync(varsFile) ? parseEnv(readFileSync(varsFile, 'utf8')) : {}
const sendsMail = Boolean(RESEND_API_KEY?.trim() && EMAIL_FROM?.trim())
const mailbox = createMailbox()
if (!sendsMail) await new Promise((done, fail) => mailbox.once('error', fail).listen(port + 1, 'localhost', done))

const server = start('npx', [
  'wrangler', 'pages', 'dev', dist,
  '--ip', 'localhost',
  '--port', String(port),
  '--persist-to', state,
  // 메일 키는 wrangler가 .dev.vars에서 읽는다. 여기 적으면 프로세스 목록에 보인다.
  '--binding', `AUTH_SECRET=${readFileSync(secretFile, 'utf8')}`, `DEV_MAILBOX_URL=${sendsMail ? '' : mailboxUrl}`,
])
console.log(`앱: http://localhost:${port}/\n로그인 코드: ${sendsMail ? '메일로 보냄' : mailboxUrl}`)

const stop = () => {
  mailbox.close()
  server.kill('SIGTERM')
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
server.on('close', (code) => process.exit(code ?? 0))
