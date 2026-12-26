// 절차 참고: https://github.com/tony070926-sudo/nine-road-baccarat-lab scripts/release-guard.mjs (커밋 a5e2bb3, MIT)
// 배포 사전 점검. 아무것도 바꾸지 않는다. 사용법: node scripts/release-guard.mjs <preview|production> [--local]
//   --local  Cloudflare에 접속하지 않고 이 컴퓨터에서 알 수 있는 것만 본다.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { loadEnv } from 'vite'
import { gateProblems } from './check-p0-gate.mjs'

export const root = resolve(import.meta.dirname, '..')
export const PRODUCTION_BRANCH = 'main'
/** Resend 메일 발송기(functions/api/v1/_lib/email.ts)가 쓰는 비밀값과 발신 주소 이름. */
const EMAIL_SECRET = 'RESEND_API_KEY'
const EMAIL_FROM = 'EMAIL_FROM'
const DEV_ONLY = 'DEV_MAILBOX_URL'
/** 확률 실험의 영상 분석(functions/api/v1/decision.ts)이 쓰는 값. 처리방침은 화면을 서버로 보내지 않는다고 적고 있어 어디에도 배포하지 않는다. */
const EXPERIMENT_SECRETS = ['GCP_PROJECT_ID', 'GCP_CLIENT_EMAIL', 'GCP_PRIVATE_KEY']
/** Vite가 빌드에 굽는 스위치 (apps/web/src/features.ts) */
const BUILD_SWITCHES = { VITE_ENABLE_CAPTURE: '자동 인식', VITE_ENABLE_PREDICTION: '확률 실험' }
const MAINTENANCE_CONFIG = 'workers/maintenance/wrangler.jsonc'
const LOCALES = ['ko', 'en', 'zh-Hans']
const DOCUMENTS = { terms: '이용약관', privacy: '개인정보처리방침' }

export function capture(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', WRANGLER_HIDE_BANNER: 'true', ...options.env } })
  if (result.error || result.status !== 0) {
    throw new Error(`실패: ${command.split('/').at(-1)} ${args.join(' ')}\n${result.error?.message ?? result.stderr + result.stdout}`)
  }
  return result.stdout
}
export const wrangler = (args, options) => capture(join(root, 'node_modules/.bin/wrangler'), args, options)

export async function readState() {
  const load = (path) => import(pathToFileURL(join(root, 'apps/web/src', path)).href)
  const file = join(root, 'wrangler.jsonc')
  const { config, error } = ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf8'))
  if (error) throw new Error('wrangler.jsonc를 읽을 수 없습니다.')
  // 셸의 값이 파일보다 앞선 결과를 준다.
  const buildEnv = loadEnv('production', join(root, 'apps/web'))
  return {
    branch: capture('git', ['branch', '--show-current']).trim(),
    dirty: capture('git', ['status', '--porcelain']).trim() !== '',
    // 이 폴더의 파일은 .DS_Store만 빼고 모두 배포된다. .gitignore에 걸린 녹화는 git status에 나오지 않는다.
    strayFiles: capture('git', ['ls-files', '--others', '--exclude=.DS_Store', '-z', 'apps/web/public']).split('\0').filter(Boolean),
    // 미리보기 배포도 이 폴더의 모든 파일을 원격 D1에 적용하므로 커밋하지 않은 변경을 따로 본다.
    dirtyMigrations: capture('git', ['status', '--porcelain', '--', 'migrations']).split('\n').filter(Boolean),
    // Vite는 셸의 VITE_ 값을 빌드에 굽는다. Node의 import.meta.env로는 보이지 않아 따로 읽는다.
    captureEnvOn: process.env.VITE_ENABLE_CAPTURE === 'true',
    predictionEnvOn: process.env.VITE_ENABLE_PREDICTION === 'true',
    envFileOn: Object.keys(BUILD_SWITCHES).filter((name) => buildEnv[name] === 'true' && process.env[name] !== 'true'),
    config,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    emailSecret: EMAIL_SECRET,
    emailFrom: EMAIL_FROM,
    age: (await load('dialogs/ageRequirement.ts')).AGE_REQUIREMENT,
    legal: (await load('screens/about/legal/index.ts')).LEGAL,
    features: (await load('features.ts')).features,
    captureGate: gateProblems(readFileSync(join(root, 'docs/validation/p0-result.md'), 'utf8')),
  }
}

const databaseOf = (config, environment) => config.env?.[environment]?.d1_databases?.find(({ binding }) => binding === 'DB')
const isRealId = (id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id ?? '') && !id.startsWith('00000000-')

function isDate(text) {
  const date = new Date(`${text}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(text ?? '') && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}

const requiredSecrets = ({ emailSecret }) => ['AUTH_SECRET', ...(emailSecret ? [emailSecret] : [])]

export function localProblems(target, state) {
  if (target !== 'preview' && target !== 'production') throw new Error('배포 대상은 preview 또는 production이어야 합니다.')
  const problems = []
  const need = (ok, problem) => ok || problems.push(problem)
  const { branch, config } = state

  if (target === 'production') {
    need(branch === PRODUCTION_BRANCH, `운영은 ${PRODUCTION_BRANCH} 브랜치에서만 배포합니다. 지금은 ${branch || '브랜치 없음'}입니다.`)
    need(!state.dirty, '커밋하지 않은 변경이 있습니다.')
  } else {
    need(branch, '브랜치에서 배포해야 합니다.')
    need(branch !== PRODUCTION_BRANCH, `${PRODUCTION_BRANCH} 브랜치에서 배포하면 운영에 올라갑니다. 다른 브랜치에서 미리보기를 배포하세요.`)
  }
  need(state.strayFiles.length === 0, `git에 없는 파일이 함께 배포됩니다. 지우거나 커밋하세요: ${state.strayFiles.join(', ')}`)
  need(state.dirtyMigrations.length === 0, `커밋하지 않은 DB 변경이 원격 D1에 적용됩니다. 커밋하거나 지우세요: ${state.dirtyMigrations.join(', ')}`)
  need(!state.captureEnvOn, 'VITE_ENABLE_CAPTURE가 켜진 셸입니다. 빌드에 자동 인식이 들어가지 않게 unset VITE_ENABLE_CAPTURE 뒤에 다시 실행하세요.')
  need(!state.predictionEnvOn, 'VITE_ENABLE_PREDICTION이 켜진 셸입니다. 빌드에 확률 실험이 들어가지 않게 unset VITE_ENABLE_PREDICTION 뒤에 다시 실행하세요.')
  need(!state.features.prediction, '다음 판 확률 실험이 켜져 있습니다. "예측하지 않는다", "화면을 서버로 보내지 않는다"는 고지와 어긋나므로 apps/web/src/features.ts에서 prediction을 끄세요.')
  need(/^[0-9a-f]{32}$/.test(state.accountId ?? ''), 'CLOUDFLARE_ACCOUNT_ID 환경 변수에 배포할 계정의 ID를 넣으세요.')

  const [preview, production] = ['preview', 'production'].map((name) => databaseOf(config, name)?.database_id)
  need(isRealId(databaseOf(config, target)?.database_id), `wrangler.jsonc의 ${target} D1 ID가 실제 값이 아닙니다.`)
  need(!isRealId(preview) || preview !== production, '미리보기와 운영이 같은 D1을 씁니다.')

  const names = new Set([config, ...Object.values(config.env ?? {})].flatMap(({ vars = {} }) => Object.keys(vars)))
  for (const name of [DEV_ONLY, ...EXPERIMENT_SECRETS, ...requiredSecrets(state)]) need(!names.has(name), `wrangler.jsonc의 vars에 ${name}이 있습니다. 비밀값과 개발용 값은 설정 파일에 넣지 않습니다.`)

  if (target === 'production') {
    for (const locale of LOCALES) {
      for (const [key, title] of Object.entries(DOCUMENTS)) {
        const document = state.legal[locale]?.[key]
        need(document?.status === 'reviewed' && isDate(document.effectiveDate), `${locale} ${title}이 검토 전 초안이거나 시행일이 없습니다.`)
      }
    }
    need(state.age.status === 'confirmed', '이용 연령이 임시값입니다. 법률 검토 뒤에 정합니다.')
    need(state.emailSecret, '로그인 코드를 보낼 메일 서비스가 없습니다.')
    need(!state.features.capture || state.captureGate.length === 0, '실제 화면으로 확인하지 못한 자동 인식이 켜져 있습니다. npm run gate:p3를 통과하거나 apps/web/src/features.ts에서 capture를 끄세요.')
  }
  // 같은 언어의 문서가 통째로 없으면 한 줄로 알린다.
  return problems.filter((problem, index) => {
    const missing = LOCALES.find((locale) => !state.legal[locale] && problem.startsWith(`${locale} `))
    return !missing || problems.findIndex((other) => other.startsWith(`${missing} `)) === index
  })
}

/** 막지는 않는다. 배포 스크립트는 파일의 값을 끄고 빌드한다. */
export function localWarnings(state) {
  return state.envFileOn.map((name) => `apps/web의 .env 파일이 ${name} 값을 켭니다. release:deploy는 끄고 빌드하지만, npm run build로 직접 만든 파일에는 ${BUILD_SWITCHES[name]}이 들어갑니다.`)
}

/** 읽기 명령만 쓴다. */
export function remoteProblems(target, state, run = wrangler) {
  const problems = []
  const need = (ok, problem) => ok || problems.push(problem)
  const project = state.config.name
  const { database_name: name, database_id: id } = databaseOf(state.config, target)

  need(JSON.parse(run(['d1', 'list', '--json'])).some((database) => database.name === name && database.uuid === id), `계정에 D1 ${name}(${id})이 없습니다.`)
  need(JSON.parse(run(['pages', 'project', 'list', '--json'])).some((entry) => entry['Project Name'] === project), `계정에 Pages 프로젝트 ${project}가 없습니다.`)

  const output = run(['pages', 'secret', 'list', '--project-name', project, '--env', target])
  if (!output.includes(`"${target}" environment`)) return [...problems, `${target} 환경의 비밀값 목록을 확인하지 못했습니다.`]
  const secrets = new Set([...output.matchAll(/^\s*- (\w+):/gm)].map((match) => match[1]))
  for (const secret of requiredSecrets(state)) need(secrets.has(secret), `${target} 환경에 비밀값 ${secret}이 없습니다.`)
  if (state.emailSecret && state.emailFrom) {
    const vars = { ...state.config.vars, ...state.config.env?.[target]?.vars }
    need(secrets.has(state.emailFrom) || Boolean(vars[state.emailFrom]), `${target} 환경에 메일 발신 주소(${state.emailFrom})가 없습니다.`)
  }
  need(!secrets.has(DEV_ONLY), `${target} 환경에 개발용 ${DEV_ONLY}이 있습니다.`)
  for (const secret of EXPERIMENT_SECRETS) need(!secrets.has(secret), `${target} 환경에 확률 실험용 ${secret} 값이 있습니다. 화면에서 실험을 꺼도 API가 영상을 Google에 보낼 수 있으니 지우세요.`)
  return problems
}

/** 막지는 않는다. 처음에는 사이트를 먼저 배포해 표를 만들어야 하므로 정기 삭제 Worker가 없는 것이 맞다. 읽기 명령만 쓴다. */
export function remoteWarnings(target, run = wrangler) {
  try {
    run(['deployments', 'status', '--config', MAINTENANCE_CONFIG, '--env', target, '--json'])
    return []
  } catch ({ message }) {
    // 10007은 계정에 그 이름의 Worker가 없다는 Cloudflare의 오류 번호다.
    if (!/code: 10007\b|has no deployments/.test(message)) return [`${target} 환경에 정기 삭제 Worker가 배포됐는지 확인하지 못했습니다. Cloudflare 대시보드의 Workers에서 확인하세요.`]
    return [`${target} 환경에 정기 삭제 Worker가 배포되지 않았습니다. 만료된 세션과 지운 슈가 지워지지 않으니, 사이트를 배포한 뒤 docs/validation/release-checklist.md의 "정기 삭제 Worker"대로 배포하세요.`]
  }
}

export function assertReady(target, problems) {
  if (problems.length > 0) throw new Error(`${target}에 배포할 수 없습니다.\n${problems.map((problem) => `- ${problem}`).join('\n')}`)
}

if (import.meta.main) {
  const [target, option] = process.argv.slice(2)
  try {
    const state = await readState()
    const warn = (warnings) => warnings.forEach((warning) => console.warn(`알림: ${warning}`))
    warn(localWarnings(state))
    assertReady(target, localProblems(target, state))
    if (option !== '--local') {
      assertReady(target, remoteProblems(target, state))
      warn(remoteWarnings(target))
    }
    console.log(`${target} 사전 점검을 통과했습니다.`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
