import { execFile, execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { onRequest as me } from '../functions/api/v1/me.ts'
import { deploy } from './deploy-pages.mjs'
import { localProblems, localWarnings, readState, remoteProblems, remoteWarnings, root } from './release-guard.mjs'
import { LOGIN_WALL, smoke, verifyIpLimit } from './release-smoke.mjs'

const ids = { local: '00000000-0000-0000-0000-000000000000', preview: '5a1f0c1e-7d1b-4b53-9b56-0d6c1c2f4a01', production: '8c2e9b77-3f0a-4a0e-8a6d-6b1f3f9e2b02' }
const database = (environment) => ({ binding: 'DB', database_name: `baccarat-scoreboard-${environment}`, database_id: ids[environment], migrations_dir: 'migrations' })
const config = (change = {}) => ({
  name: 'baccarat-scoreboard',
  pages_build_output_dir: './apps/web/dist',
  d1_databases: [database('local')],
  env: { preview: { d1_databases: [database('preview')] }, production: { d1_databases: [database('production')] } },
  ...change,
})
const text = { status: 'reviewed', effectiveDate: '2027-02-01' }
const ready = (change = {}) => ({
  branch: 'main',
  dirty: false,
  config: config(),
  accountId: 'a'.repeat(32),
  emailSecret: 'EMAIL_API_KEY',
  emailFrom: 'EMAIL_FROM',
  age: { minimum: 21, status: 'confirmed' },
  legal: { ko: { terms: text, privacy: text }, en: { terms: text, privacy: text }, 'zh-Hans': { terms: text, privacy: text } },
  features: { capture: true },
  captureGate: [],
  strayFiles: [],
  dirtyMigrations: [],
  captureEnvOn: false,
  predictionEnvOn: false,
  envFileOn: [],
  ...change,
})
const preview = (change = {}) => ready({ branch: 'worktree-phase-6-release', ...change })

describe('사전 점검: 이 컴퓨터에서 알 수 있는 것', () => {
  it('준비가 끝났으면 문제가 없다', () => {
    expect(localProblems('production', ready())).toEqual([])
    expect(localProblems('preview', preview())).toEqual([])
  })

  it.each([undefined, '', 'prod', 'Preview', 'toString'])('대상이 %j이면 거절한다', (target) => {
    expect(() => localProblems(target, ready())).toThrow('preview 또는 production')
  })

  it('운영은 main의 깨끗한 상태에서만, 미리보기는 main이 아닌 브랜치에서만', () => {
    expect(localProblems('production', ready({ branch: 'feature' }))).toEqual([expect.stringContaining('main')])
    expect(localProblems('production', ready({ dirty: true }))).toEqual([expect.stringContaining('커밋하지 않은')])
    expect(localProblems('preview', preview({ branch: 'main' }))).toEqual([expect.stringContaining('main')])
    expect(localProblems('preview', preview({ branch: '' }))).toEqual([expect.stringContaining('브랜치')])
    expect(localProblems('preview', preview({ dirty: true }))).toEqual([])
  })

  it('가짜이거나 형식이 틀린 D1 ID를 거절한다', () => {
    for (const id of ['00000000-0000-0000-0000-000000000001', 'x', undefined]) {
      const env = { ...config().env, preview: { d1_databases: [{ ...database('preview'), database_id: id }] } }
      expect(localProblems('preview', preview({ config: config({ env }) })), id).toEqual([expect.stringContaining('D1')])
      // 다른 환경이 아직 준비되지 않은 것은 막지 않는다.
      expect(localProblems('production', ready({ config: config({ env }) })), id).toEqual([])
    }
    expect(localProblems('preview', preview({ config: config({ env: {} }) }))).toEqual([expect.stringContaining('D1')])
  })

  it('미리보기와 운영이 같은 D1을 쓰면 거절한다', () => {
    const env = { preview: { d1_databases: [{ ...database('preview'), database_id: ids.production }] }, production: config().env.production }
    for (const [target, state] of [['preview', preview], ['production', ready]]) {
      expect(localProblems(target, state({ config: config({ env }) }))).toEqual([expect.stringContaining('같은 D1')])
    }
  })

  it('설정 파일에 비밀값이나 개발용 값이 있으면 거절한다', () => {
    for (const name of ['AUTH_SECRET', 'DEV_MAILBOX_URL', 'EMAIL_API_KEY', 'GCP_PROJECT_ID', 'GCP_CLIENT_EMAIL', 'GCP_PRIVATE_KEY']) {
      expect(localProblems('preview', preview({ config: config({ vars: { [name]: 'x' } }) })), name).toEqual([expect.stringContaining(name)])
      const env = { ...config().env, preview: { ...config().env.preview, vars: { [name]: 'x' } } }
      expect(localProblems('preview', preview({ config: config({ env }) })), name).toEqual([expect.stringContaining(name)])
    }
  })

  it('계정 ID를 환경 변수로 정하지 않으면 거절한다', () => {
    for (const accountId of [undefined, '', 'abc']) expect(localProblems('preview', preview({ accountId }))).toEqual([expect.stringContaining('CLOUDFLARE_ACCOUNT_ID')])
  })

  it('운영: 초안인 약관, 없는 시행일, 임시 연령, 메일 발송기가 없으면 거절한다. 미리보기는 막지 않는다', () => {
    const draft = { status: 'draft', effectiveDate: null }
    const legal = { ...ready().legal, en: { terms: draft, privacy: text } }
    expect(localProblems('production', ready({ legal }))).toEqual([expect.stringContaining('en 이용약관')])
    for (const effectiveDate of [null, '', '2027-2-1', '2027-02-31']) {
      expect(localProblems('production', ready({ legal: { ...ready().legal, ko: { terms: text, privacy: { ...text, effectiveDate } } } })), effectiveDate).toEqual([expect.stringContaining('ko 개인정보처리방침')])
    }
    const { ko, en } = ready().legal
    expect(localProblems('production', ready({ legal: { ko, en } }))).toEqual([expect.stringContaining('zh-Hans')])
    expect(localProblems('production', ready({ age: { minimum: 21, status: 'provisional' } }))).toEqual([expect.stringContaining('연령')])
    expect(localProblems('production', ready({ emailSecret: null }))).toEqual([expect.stringContaining('메일')])
    expect(localProblems('preview', preview({ legal: { ko: { terms: draft, privacy: draft } }, age: { minimum: 21, status: 'provisional' }, emailSecret: null }))).toEqual([])
  })

  it('운영: 실제 화면으로 확인하지 못한 자동 인식을 켜 두면 거절한다. 끄거나 미리보기면 막지 않는다', () => {
    const captureGate = ['pc_capture: pending']
    expect(localProblems('production', ready({ captureGate }))).toEqual([expect.stringContaining('자동 인식')])
    expect(localProblems('production', ready({ captureGate, features: { capture: false } }))).toEqual([])
    expect(localProblems('preview', preview({ captureGate }))).toEqual([])
  })

  it('git에 없는 파일이 배포되는 폴더에 있으면 어디에도 배포하지 않는다', () => {
    const strayFiles = ['apps/web/public/녹화.mp4']
    expect(localProblems('production', ready({ strayFiles }))).toEqual([expect.stringContaining('녹화.mp4')])
    expect(localProblems('preview', preview({ strayFiles }))).toEqual([expect.stringContaining('녹화.mp4')])
  })

  it('셸에 VITE_ENABLE_CAPTURE가 켜져 있으면 어디에도 배포하지 않는다', () => {
    expect(localProblems('production', ready({ captureEnvOn: true }))).toEqual([expect.stringContaining('VITE_ENABLE_CAPTURE')])
    expect(localProblems('preview', preview({ captureEnvOn: true }))).toEqual([expect.stringContaining('VITE_ENABLE_CAPTURE')])
  })

  it('다음 판 확률 실험이 셸이나 코드에서 켜져 있으면 어디에도 배포하지 않는다', () => {
    for (const [target, state] of [['production', ready], ['preview', preview]]) {
      expect(localProblems(target, state({ predictionEnvOn: true }))).toEqual([expect.stringContaining('VITE_ENABLE_PREDICTION')])
      expect(localProblems(target, state({ features: { capture: false, prediction: true } }))).toEqual([expect.stringContaining('확률 실험')])
      expect(localProblems(target, state({ features: { capture: false, prediction: false } }))).toEqual([])
    }
  })

  it('apps/web의 .env 파일이 실험을 켜면 막지는 않고 알린다. 배포 스크립트는 끄고 빌드한다', () => {
    expect(localWarnings(preview())).toEqual([])
    for (const name of ['VITE_ENABLE_CAPTURE', 'VITE_ENABLE_PREDICTION']) {
      expect(localWarnings(preview({ envFileOn: [name] }))).toEqual([expect.stringContaining(name)])
      expect(localProblems('preview', preview({ envFileOn: [name] }))).toEqual([])
    }
  })

  it('커밋하지 않은 DB 변경이 있으면 dirty를 허용하는 미리보기에도 배포하지 않는다', () => {
    const dirtyMigrations = ['?? migrations/0009_test.sql']
    expect(localProblems('preview', preview({ dirty: true, dirtyMigrations }))).toEqual([expect.stringContaining('migrations/0009_test.sql')])
    expect(localProblems('production', ready({ dirtyMigrations }))).toEqual([expect.stringContaining('migrations/0009_test.sql')])
  })

  it('준비한 것이 없으면 빠진 것을 모두 알린다', () => {
    const draft = { status: 'draft', effectiveDate: null }
    const documents = { terms: draft, privacy: draft }
    const env = Object.fromEntries(['preview', 'production'].map((name) => [name, { d1_databases: [{ ...database(name), database_id: ids.local }] }]))
    const change = { config: config({ env }), emailSecret: null, age: { minimum: 21, status: 'provisional' }, legal: { ko: documents, en: documents, 'zh-Hans': documents }, captureGate: ['pc_capture: pending'] }
    const production = localProblems('production', ready(change)).join('\n')
    for (const word of ['연령', '이용약관', '개인정보처리방침', '메일', 'D1', '자동 인식']) expect(production).toContain(word)
    expect(localProblems('preview', preview(change))).toEqual([expect.stringContaining('D1')])
  })

  it('저장소에서 점검할 값을 읽는다. 준비하면서 바뀌는 값은 정해 두지 않는다', async () => {
    const document = { status: expect.stringMatching(/^(draft|reviewed)$/) }
    const documents = { terms: document, privacy: document }
    const environment = { d1_databases: [{ binding: 'DB' }] }
    await expect(readState()).resolves.toMatchObject({
      config: { name: 'baccarat-scoreboard', env: { preview: environment, production: environment } },
      age: { status: expect.stringMatching(/^(provisional|confirmed)$/) },
      legal: { ko: documents, en: documents, 'zh-Hans': documents },
      features: { capture: expect.any(Boolean), prediction: expect.any(Boolean) },
      captureGate: expect.any(Array),
      strayFiles: expect.any(Array),
      dirtyMigrations: expect.any(Array),
      captureEnvOn: expect.any(Boolean),
      predictionEnvOn: expect.any(Boolean),
      envFileOn: expect.any(Array),
    })
  })
})

describe('명령으로 부른 점검', { timeout: 60_000 }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-guard-'))
  const repository = join(folder, 'repository')
  const site = join(repository, 'apps/web/public')
  beforeAll(() => {
    mkdirSync(site, { recursive: true })
    cpSync(join(root, 'apps/web/public/_headers'), join(site, '_headers'))
    cpSync(import.meta.dirname, join(repository, 'scripts'), { recursive: true })
    symlinkSync(join(root, 'node_modules'), join(repository, 'node_modules'))
    symlinkSync(repository, join(folder, 'link'))
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  // vitest가 회귀 시험용으로 켜 둔 VITE_ENABLE_CAPTURE는 배포 셸에 없으므로 빼고 흉내 낸다. undefined 값은 자식에게 넘어가지 않는다.
  const run = (path, args = [], env = {}) =>
    new Promise((done) =>
      execFile(process.execPath, [join(folder, path), ...args], { env: { ...process.env, VITE_ENABLE_CAPTURE: undefined, VITE_ENABLE_PREDICTION: undefined, CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), ...env } }, (error, stdout, stderr) => done({ status: error ? error.code : 0, output: stdout + stderr })),
    )

  it.each(['release-guard', 'deploy-pages', 'release-smoke', 'check-p0-gate', 'android-check', 'android-assets'])('%s를 링크가 든 경로로 불러도 건너뛰지 않는다', async (name) => {
    // 아직 빈 저장소라서 하는 일이 있으면 실패해야 한다.
    const { status, output } = await run(`link/scripts/${name}.mjs`)
    expect(output).not.toBe('')
    expect(status).toBe(1)
  })

  it('준비를 마친 저장소는 통과하고, .gitignore에 걸린 녹화를 배포되는 폴더에 두면 막는다', async () => {
    for (const path of ['docs', 'apps/web/src']) symlinkSync(join(root, path), join(repository, path))
    cpSync(join(root, '.gitignore'), join(repository, '.gitignore'))
    writeFileSync(join(repository, 'wrangler.jsonc'), JSON.stringify(config()))
    execFileSync('git', ['init', '-q', '-b', 'feature'], { cwd: repository })
    execFileSync('git', ['add', 'apps/web/public'], { cwd: repository })
    // 맥이 만드는 이 파일은 wrangler가 올리지 않는다.
    writeFileSync(join(site, '.DS_Store'), '')
    const guard = (env) => run('repository/scripts/release-guard.mjs', ['preview', '--local'], env)
    expect(await guard()).toEqual({ status: 0, output: 'preview 사전 점검을 통과했습니다.\n' })

    // 셸에 남은 VITE_ 값도 readState가 읽어 막는다.
    for (const name of ['VITE_ENABLE_CAPTURE', 'VITE_ENABLE_PREDICTION']) {
      expect(await guard({ [name]: 'true' })).toEqual({ status: 1, output: expect.stringContaining(name) })
    }

    // .env 파일의 값은 알리기만 한다. 셸에서 끈 값은 파일보다 앞서므로 알리지 않는다.
    const envFile = join(repository, 'apps/web/.env.local')
    writeFileSync(envFile, 'VITE_ENABLE_CAPTURE=true\nVITE_ENABLE_PREDICTION=true\n')
    const { status, output } = await guard({ VITE_ENABLE_PREDICTION: 'false' })
    expect(status).toBe(0)
    expect(output).toContain('VITE_ENABLE_CAPTURE')
    expect(output).not.toContain('VITE_ENABLE_PREDICTION')
    rmSync(envFile)

    writeFileSync(join(site, '녹화.mp4'), '')
    expect(await guard()).toEqual({ status: 1, output: expect.stringContaining('녹화.mp4') })
  })
})

/** Cloudflare에 접속하지 않는 가짜 wrangler */
function fakeWrangler(change = {}) {
  const calls = []
  const answers = {
    'd1 list': JSON.stringify([{ name: 'baccarat-scoreboard-preview', uuid: ids.preview }, { name: 'baccarat-scoreboard-production', uuid: ids.production }]),
    'pages project': JSON.stringify([{ 'Project Name': 'baccarat-scoreboard', 'Project Domains': 'baccarat-scoreboard.pages.dev' }]),
    'pages secret':
      'The "preview" environment of your Pages project\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted',
    'd1 migrations': '✅ No migrations to apply!',
    'pages deploy': '',
    'deployments status': '{"id":"d1"}',
    ...change,
  }
  const run = (args) => {
    calls.push(args.join(' '))
    const answer = answers[args.slice(0, 2).join(' ')]
    return typeof answer === 'function' ? answer(args) : answer
  }
  return { run, calls }
}

describe('사전 점검: Cloudflare에 물어보는 것', () => {
  it('D1, 프로젝트, 비밀값이 모두 있으면 문제가 없고 읽기 명령만 쓴다', () => {
    const { run, calls } = fakeWrangler()
    expect(remoteProblems('preview', preview(), run)).toEqual([])
    expect(calls).toEqual(['d1 list --json', 'pages project list --json', 'pages secret list --project-name baccarat-scoreboard --env preview'])
  })

  it.each([
    ['D1', { 'd1 list': JSON.stringify([{ name: 'baccarat-scoreboard-preview', uuid: ids.production }]) }],
    ['프로젝트', { 'pages project': '[]' }],
    ['AUTH_SECRET', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET_OLD: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted' }],
    ['EMAIL_API_KEY', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_FROM: Value Encrypted' }],
    ['EMAIL_FROM', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted' }],
    ['DEV_MAILBOX_URL', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted\n  - DEV_MAILBOX_URL: Value Encrypted' }],
    ...['GCP_PROJECT_ID', 'GCP_CLIENT_EMAIL', 'GCP_PRIVATE_KEY'].map((name) => [name, { 'pages secret': `The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted\n  - ${name}: Value Encrypted` }]),
    ['환경', { 'pages secret': 'The "production" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted' }],
  ])('%s 문제를 알린다', (word, change) => {
    expect(remoteProblems('preview', preview(), fakeWrangler(change).run)).toEqual([expect.stringContaining(word)])
  })

  it('EMAIL_FROM이 비밀값 대신 wrangler.jsonc의 vars에 있어도 인정한다', () => {
    const withVar = preview({ config: config({ vars: { EMAIL_FROM: 'noreply@example.com' } }) })
    const withoutSecret = fakeWrangler({
      'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted',
    })
    expect(remoteProblems('preview', withVar, withoutSecret.run)).toEqual([])
  })

  it('정기 삭제 Worker가 그 환경에 배포돼 있으면 알릴 것이 없고 읽기 명령만 쓴다', () => {
    const { run, calls } = fakeWrangler()
    expect(remoteWarnings('preview', run)).toEqual([])
    expect(calls).toEqual(['deployments status --config workers/maintenance/wrangler.jsonc --env preview --json'])
  })

  // wrangler 4.177이 실제로 내는 문구다.
  it.each([
    ['계정에 없으면', 'This Worker does not exist on your account. [code: 10007]', '배포되지 않았습니다'],
    ['배포한 적이 없으면', 'The Worker baccarat-scoreboard-maintenance-production has no deployments.', '배포되지 않았습니다'],
    ['권한이 없어 볼 수 없으면', 'Authentication error [code: 10000]', '확인하지 못했습니다'],
  ])('정기 삭제 Worker가 %s 그렇게 알린다', (_, message, expected) => {
    const { run } = fakeWrangler({ 'deployments status': () => { throw new Error(message) } })
    expect(remoteWarnings('production', run)).toEqual([expect.stringMatching(new RegExp(`production.*정기 삭제 Worker.*${expected}`))])
  })
})

describe('배포 순서', () => {
  const deployed = { type: 'pages-deploy-detailed', pages_project: 'baccarat-scoreboard', environment: 'preview', production_branch: 'main', deployment_id: 'd1', url: 'https://abc.baccarat-scoreboard.pages.dev' }
  function tools(change = {}) {
    const steps = []
    const wrangler = fakeWrangler(change.wrangler)
    return {
      steps,
      options: {
        state: change.state ?? preview(),
        wrangler: (args, options) => (steps.push(`wrangler ${args.slice(0, 3).join(' ')}`), wrangler.run(args, options)),
        npm: (script) => (steps.push(`npm ${script}`), change.npm?.(script)),
        readDeployment: () => ({ ...deployed, ...change.deployed }),
        smoke: async (url) => (steps.push(`동작 확인 ${url}`), change.smoke ?? []),
        confirm: async () => (steps.push('사람 확인'), change.confirm ?? false),
        log: change.log ?? (() => {}),
      },
    }
  }

  it('비밀값 확인과 사전 점검 → 검사 → DB 변경 → 배포 → 동작 확인', async () => {
    const { steps, options } = tools()
    await expect(deploy('preview', options)).resolves.toBe(deployed.url)
    expect(steps).toEqual([
      'wrangler d1 list --json', 'wrangler pages project list', 'wrangler pages secret list', 'wrangler deployments status --config',
      'npm check', 'npm build',
      'wrangler d1 migrations apply', 'wrangler d1 migrations list',
      'wrangler pages deploy apps/web/dist',
      `동작 확인 ${deployed.url}`,
    ])
  })

  it.each([
    ['사전 점검', { state: preview({ accountId: '' }) }, 0],
    ['비밀값', { wrangler: { 'pages secret': 'The "preview" environment' } }, 3],
    ['검사', { npm: () => { throw new Error('검사 실패') } }, 5],
    ['DB 변경', { wrangler: { 'd1 migrations': (args) => (args.includes('list') ? '0002_next.sql' : '') } }, 8],
  ])('%s에서 막히면 다음 단계로 가지 않는다', async (_, change, count) => {
    const { steps, options } = tools(change)
    await expect(deploy('preview', options)).rejects.toThrow()
    expect(steps).toHaveLength(count)
    expect(steps.join()).not.toContain('pages deploy')
  })

  it('정기 삭제 Worker가 없으면 알리고 배포는 계속한다', async () => {
    const lines = []
    const missing = () => { throw new Error('This Worker does not exist on your account. [code: 10007]') }
    const { options } = tools({ wrangler: { 'deployments status': missing }, log: (line) => lines.push(line) })
    await expect(deploy('preview', options)).resolves.toBe(deployed.url)
    expect(lines).toContainEqual(expect.stringContaining('정기 삭제 Worker'))
  })

  it('다른 곳에 배포됐거나 동작 확인에 실패하면 실패로 끝난다', async () => {
    for (const change of [{ deployed: { environment: 'production' } }, { deployed: { url: 'https://evil.example' } }, { deployed: { production_branch: 'dev' } }, { smoke: ['health가 500'] }]) {
      await expect(deploy('preview', tools(change).options)).rejects.toThrow()
    }
  })

  it('동작 확인에 실패하면 되돌리라고 하고, 로그인 화면에 막혀 확인하지 못했으면 그렇게만 알린다', async () => {
    await expect(deploy('preview', tools({ smoke: ['health가 500'] }).options)).rejects.toThrow(/되돌리세요[^]*health가 500/)
    const { message } = await deploy('preview', tools({ smoke: [LOGIN_WALL] }).options).catch((error) => error)
    expect(message).toContain(LOGIN_WALL)
    expect(message).not.toContain('되돌리세요')
  })

  it('운영은 사람이 확인하지 않으면 아무것도 바꾸지 않는다', async () => {
    const secrets = {
      'pages secret': 'The "production" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - EMAIL_FROM: Value Encrypted',
    }
    const refused = tools({ state: ready(), wrangler: secrets })
    await expect(deploy('production', refused.options)).rejects.toThrow('확인')
    expect(refused.steps.at(-1)).toBe('사람 확인')
    expect(refused.steps.join()).not.toMatch(/migrations|pages deploy/)
    const accepted = tools({ state: ready(), wrangler: secrets, confirm: true, deployed: { environment: 'production' } })
    await expect(deploy('production', accepted.options)).resolves.toBe(deployed.url)
  })
})

describe('서버 오류 표', () => {
  it('서버가 로그에 남기는 코드를 점검표가 모두 설명한다', () => {
    const source = readFileSync(join(root, 'functions/api/v1/_lib/http.ts'), 'utf8')
    const checklist = readFileSync(join(root, 'docs/validation/release-checklist.md'), 'utf8')
    // route()는 429와 500 이상만 남긴다. INTERNAL 자리에는 코드 대신 오류의 이름이 남는다.
    const logged = [...source.matchAll(/^ {2}(\w+): \[(\d+),/gm)].filter(([, code, status]) => code !== 'INTERNAL' && (status === '429' || Number(status) >= 500))
    const codes = logged.map(([, code]) => code)
    expect(codes).toContain('NOT_CONFIGURED')
    expect(codes.filter((code) => !checklist.includes(`| \`${code}\` |`))).toEqual([])
  })
})

describe('동작 확인', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })
  const headersFile = readFileSync(join(root, 'apps/web/public/_headers'), 'utf8')
  const header = (name) => headersFile.match(new RegExp(`^\\s*${name}: (.+)$`, 'm'))[1]
  const policy = header('Content-Security-Policy')
  const files = '<script type="module" crossorigin src="/assets/index-1.js"></script><link rel="stylesheet" crossorigin href="/assets/index-1.css">'
  const page = ({ csp = policy, head = files } = {}) => ({
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': csp,
      'strict-transport-security': header('Strict-Transport-Security'),
      'x-content-type-options': header('X-Content-Type-Options'),
      'x-frame-options': header('X-Frame-Options'),
      'referrer-policy': header('Referrer-Policy'),
      'permissions-policy': header('Permissions-Policy'),
    },
    body: `<!doctype html>${head}<div id="root"></div>`,
  })
  /** 정상 화면에서 보안 헤더 하나만 뺀 응답 */
  const without = (name) => {
    const response = page()
    delete response.headers[name]
    return response
  }
  const file = (type) => ({ status: 200, headers: { 'content-type': type } })

  /** answer가 답하지 않은 요청에는 정상 배포처럼 답한다. */
  async function against(answer, look, options = { attempts: 1 }) {
    const answers = {
      'GET /': page(),
      'GET /shoes': page(),
      'GET /assets/index-1.js': file('application/javascript'),
      'GET /assets/index-1.css': file('text/css; charset=utf-8'),
      'GET /api/v1/health': { status: 200, body: '{"status":"ok"}' },
      'GET /api/v1/me': { status: 401, body: '{}' },
      'GET /api/v1/shoes': { status: 401, body: '{}' },
      'POST /api/v1/auth/code': { status: 403, body: '{}' },
      'POST /api/v1/auth/code?smoke=1': { status: 400, body: '{}' },
    }
    const server = createServer(async (request, response) => {
      const key = `${request.method} ${request.url}`
      const { status, headers, body } = (await answer(key, request)) ?? answers[key] ?? { status: 404 }
      response.writeHead(status, headers).end(body)
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    try {
      look(await smoke(`http://127.0.0.1:${server.address().port}`, options))
    } finally {
      server.close()
    }
  }

  it('모두 정상이면 문제가 없다', () => against(() => {}, (problems) => expect(problems).toEqual([])))
  it.each([
    ['/', '보안 헤더 없음', { 'GET /': { ...page(), headers: {} } }],
    ['/', '앱의 코드를 막는 정책', { 'GET /': page({ csp: "default-src 'none'; frame-ancestors 'none'" }) }],
    ['/', '아무 코드나 허용하는 정책', { 'GET /': page({ csp: `${policy}; script-src-elem *` }) }],
    ['/', 'HSTS가 빠진 응답', { 'GET /': without('strict-transport-security') }],
    ['/', '틀 안에 넣기 금지가 빠진 응답', { 'GET /': without('x-frame-options') }],
    // Cloudflare Pages는 없는 파일에 index.html을 200으로 준다.
    ['/', 'js 대신 온 화면', { 'GET /assets/index-1.js': page() }],
    ['/', '없는 css', { 'GET /assets/index-1.css': { status: 404 } }],
    ['/', 'js를 부르지 않는 화면', { 'GET /': page({ head: '' }) }],
    ['/shoes', '없는 화면', { 'GET /shoes': { status: 404 } }],
    ['/api/v1/health', 'API 대신 온 화면', { 'GET /api/v1/health': page() }],
    ['/api/v1/me', '로그인하지 않아도 열림', { 'GET /api/v1/me': { status: 200, body: '{}' } }],
    ['/api/v1/auth/code', '다른 사이트의 요청을 받음', { 'POST /api/v1/auth/code': { status: 200, body: '{}' } }],
    ['/api/v1/auth/code?smoke=1', '메일 발송기 미설정(503)', { 'POST /api/v1/auth/code?smoke=1': { status: 503, body: '{}' } }],
  ])('%s 문제를 알린다 (%s)', (path, _, change) => against((key) => change[key], (problems) => expect(problems).toEqual([expect.stringContaining(`${path}:`)])))

  it('DB를 연결하지 않은 배포를 알린다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // 진짜 API로 확인한다. 쿠키의 이름이나 모양이 바뀌면 DB를 찾아보기 전에 401이 나온다.
    const withoutDatabase = async (key, { headers }) => {
      if (key !== 'GET /api/v1/me') return undefined
      const response = await me({ request: new Request('http://localhost/api/v1/me', { headers }), env: {}, params: {} })
      return { status: response.status, body: await response.text() }
    }
    await against(withoutDatabase, (problems) => expect(problems).toEqual([expect.stringContaining('/api/v1/me: ')]))
  })

  it('Cloudflare Access에 막히면 다시 시도하지 않고 확인하지 못했다고 알린다. 서비스 토큰이 있으면 확인한다', async () => {
    const wall = { status: 302, headers: { location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/x' } }
    const access = (_, { headers }) => (headers['cf-access-client-id'] === 'id' && headers['cf-access-client-secret'] === 'secret' ? undefined : wall)
    await against(access, (problems) => expect(problems).toEqual([LOGIN_WALL]), {})
    vi.stubEnv('CLOUDFLARE_ACCESS_CLIENT_ID', 'id')
    vi.stubEnv('CLOUDFLARE_ACCESS_CLIENT_SECRET', 'secret')
    await against(access, (problems) => expect(problems).toEqual([]))
  })

  it('CF-Connecting-IP 헤더 위조로 요청 제한을 피할 수 있는지 점검한다', async () => {
    let count = 0
    const makeServer = async (handler) => {
      const server = createServer(handler)
      await new Promise((done) => server.listen(0, '127.0.0.1', done))
      return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
    }

    // 실제 접속 IP로 묶어 제한하는 정상 배포: 헤더를 바꿔도 429가 나온다.
    const safe = await makeServer((_, response) => {
      count += 1
      response.writeHead(count >= 5 ? 429 : 400, { 'content-type': 'application/json' }).end('{}')
    })
    try {
      expect(await verifyIpLimit(safe.url, { maxRequests: 10 })).toEqual([])
    } finally {
      safe.close()
    }

    // 클라이언트가 보낸 헤더를 그대로 믿어 매번 새 IP로 세는 취약한 배포: 429가 걸리지 않아 실패로 알린다.
    const spoofable = await makeServer((_, response) => {
      response.writeHead(400, { 'content-type': 'application/json' }).end('{}')
    })
    try {
      expect(await verifyIpLimit(spoofable.url, { maxRequests: 5 })).toEqual([expect.stringContaining('CF-Connecting-IP')])
    } finally {
      spoofable.close()
    }
  })
})
