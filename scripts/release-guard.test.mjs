import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { deploy } from './deploy-pages.mjs'
import { localProblems, readState, remoteProblems } from './release-guard.mjs'
import { smoke } from './release-smoke.mjs'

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
  age: { minimum: 21, status: 'confirmed' },
  legal: { ko: { terms: text, privacy: text }, en: { terms: text, privacy: text }, 'zh-Hans': { terms: text, privacy: text } },
  features: { capture: true },
  captureGate: [],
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
    for (const name of ['AUTH_SECRET', 'DEV_MAILBOX_URL', 'EMAIL_API_KEY']) {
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

  it('지금 저장소의 상태: 운영과 미리보기 모두 배포할 수 없다', async () => {
    const state = await readState()
    expect(Object.keys(state.legal)).toEqual(['ko', 'en', 'zh-Hans'])
    const production = localProblems('production', state).join('\n')
    for (const word of ['연령', '이용약관', '개인정보처리방침', '메일', 'D1', '자동 인식']) expect(production).toContain(word)
    expect(localProblems('preview', state).join('\n')).toContain('D1')
  })
})

/** Cloudflare에 접속하지 않는 가짜 wrangler */
function fakeWrangler(change = {}) {
  const calls = []
  const answers = {
    'd1 list': JSON.stringify([{ name: 'baccarat-scoreboard-preview', uuid: ids.preview }, { name: 'baccarat-scoreboard-production', uuid: ids.production }]),
    'pages project': JSON.stringify([{ 'Project Name': 'baccarat-scoreboard', 'Project Domains': 'baccarat-scoreboard.pages.dev' }]),
    'pages secret': 'The "preview" environment of your Pages project\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted',
    'd1 migrations': '✅ No migrations to apply!',
    'pages deploy': '',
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
    ['AUTH_SECRET', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET_OLD: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted' }],
    ['EMAIL_API_KEY', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted' }],
    ['DEV_MAILBOX_URL', { 'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted\n  - DEV_MAILBOX_URL: Value Encrypted' }],
    ['환경', { 'pages secret': 'The "production" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted' }],
  ])('%s 문제를 알린다', (word, change) => {
    expect(remoteProblems('preview', preview(), fakeWrangler(change).run)).toEqual([expect.stringContaining(word)])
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
        log: () => {},
      },
    }
  }

  it('비밀값 확인과 사전 점검 → 검사 → DB 변경 → 배포 → 동작 확인', async () => {
    const { steps, options } = tools()
    await expect(deploy('preview', options)).resolves.toBe(deployed.url)
    expect(steps).toEqual([
      'wrangler d1 list --json', 'wrangler pages project list', 'wrangler pages secret list',
      'npm check', 'npm build',
      'wrangler d1 migrations apply', 'wrangler d1 migrations list',
      'wrangler pages deploy apps/web/dist',
      `동작 확인 ${deployed.url}`,
    ])
  })

  it.each([
    ['사전 점검', { state: preview({ accountId: '' }) }, 0],
    ['비밀값', { wrangler: { 'pages secret': 'The "preview" environment' } }, 3],
    ['검사', { npm: () => { throw new Error('검사 실패') } }, 4],
    ['DB 변경', { wrangler: { 'd1 migrations': (args) => (args.includes('list') ? '0002_next.sql' : '') } }, 7],
  ])('%s에서 막히면 다음 단계로 가지 않는다', async (_, change, count) => {
    const { steps, options } = tools(change)
    await expect(deploy('preview', options)).rejects.toThrow()
    expect(steps).toHaveLength(count)
    expect(steps.join()).not.toContain('pages deploy')
  })

  it('다른 곳에 배포됐거나 동작 확인에 실패하면 실패로 끝난다', async () => {
    for (const change of [{ deployed: { environment: 'production' } }, { deployed: { url: 'https://evil.example' } }, { deployed: { production_branch: 'dev' } }, { smoke: ['health가 500'] }]) {
      await expect(deploy('preview', tools(change).options)).rejects.toThrow()
    }
  })

  it('운영은 사람이 확인하지 않으면 아무것도 바꾸지 않는다', async () => {
    const secrets = { 'pages secret': 'The "production" environment\n  - AUTH_SECRET: Value Encrypted\n  - EMAIL_API_KEY: Value Encrypted' }
    const refused = tools({ state: ready(), wrangler: secrets })
    await expect(deploy('production', refused.options)).rejects.toThrow('확인')
    expect(refused.steps.at(-1)).toBe('사람 확인')
    expect(refused.steps.join()).not.toMatch(/migrations|pages deploy/)
    const accepted = tools({ state: ready(), wrangler: secrets, confirm: true, deployed: { environment: 'production' } })
    await expect(deploy('production', accepted.options)).resolves.toBe(deployed.url)
  })
})

describe('동작 확인', () => {
  async function against(change, look) {
    const page = { status: 200, headers: { 'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff' }, body: '<div id="root"></div>' }
    const answers = {
      'GET /': page,
      'GET /shoes': page,
      'GET /api/v1/health': { status: 200, body: '{"status":"ok"}' },
      'GET /api/v1/me': { status: 401, body: '{}' },
      'GET /api/v1/shoes': { status: 401, body: '{}' },
      'POST /api/v1/auth/code': { status: 403, body: '{}' },
      ...change,
    }
    const server = createServer((request, response) => {
      const answer = answers[`${request.method} ${request.url}`] ?? { status: 404 }
      response.writeHead(answer.status, answer.headers).end(answer.body)
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    try {
      look(await smoke(`http://127.0.0.1:${server.address().port}`, { attempts: 1 }))
    } finally {
      server.close()
    }
  }

  it('모두 정상이면 문제가 없다', () => against({}, (problems) => expect(problems).toEqual([])))
  it.each([
    ['/', { 'GET /': { status: 200, body: '<div id="root"></div>' } }],
    ['/shoes', { 'GET /shoes': { status: 404 } }],
    ['/api/v1/health', { 'GET /api/v1/health': { status: 200, body: '<!doctype html>' } }],
    ['/api/v1/me', { 'GET /api/v1/me': { status: 200, body: '{}' } }],
    ['/api/v1/auth/code', { 'POST /api/v1/auth/code': { status: 200, body: '{}' } }],
  ])('%s 문제를 알린다', (path, change) => against(change, (problems) => expect(problems).toEqual([expect.stringContaining(path)])))
})
