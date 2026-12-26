// 절차 참고: https://github.com/tony070926-sudo/nine-road-baccarat-lab scripts/deploy-pages.mjs (커밋 a5e2bb3, MIT)
// 배포. 사용법: node scripts/deploy-pages.mjs <preview|production>
// 순서: 비밀값 확인과 사전 점검 → 검사 → DB 변경 → 배포 → 동작 확인 (TRD 11장). 하나라도 실패하면 멈춘다.
// 운영은 사람이 터미널에서 직접 확인해야 한다. 자동화에서는 실행되지 않는다.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { assertReady, localProblems, PRODUCTION_BRANCH, readState, remoteProblems, remoteWarnings, root, wrangler } from './release-guard.mjs'
import { LOGIN_WALL, smoke } from './release-smoke.mjs'

function runNpm(script) {
  // 개발 셸이나 apps/web/.env.local에 남은 값이 배포 번들에 자동 인식이나 확률 실험을 구워 넣지 않게 끈다.
  // 빼기만 하면 Vite가 .env 파일의 값을 쓴다. 셸의 값이 파일보다 앞선다.
  const env = { ...process.env, VITE_ENABLE_CAPTURE: 'false', VITE_ENABLE_PREDICTION: 'false' }
  const { status } = spawnSync('npm', ['run', '--silent', script], { cwd: root, stdio: 'inherit', env })
  if (status !== 0) throw new Error(`npm run ${script}에 실패했습니다.`)
}

async function askPerson() {
  if (!process.stdin.isTTY) return false
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await terminal.question('운영 DB와 사이트를 바꿉니다. 계속하려면 production을 입력하세요: ')).trim() === 'production'
  } finally {
    terminal.close()
  }
}

const readDeployment = (file) =>
  readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).findLast(({ type }) => type === 'pages-deploy-detailed')

const defaults = { wrangler, npm: runNpm, readDeployment, smoke, confirm: askPerson, log: console.log }

export async function deploy(target, options = {}) {
  const tools = { ...defaults, ...options }
  const state = options.state ?? (await readState())
  const { name: project, pages_build_output_dir: output } = state.config

  tools.log('1/5 비밀값 확인과 사전 점검')
  assertReady(target, localProblems(target, state))
  assertReady(target, remoteProblems(target, state, tools.wrangler))
  for (const warning of remoteWarnings(target, tools.wrangler)) tools.log(`알림: ${warning}`)

  tools.log('2/5 검사와 빌드')
  tools.npm('check')
  tools.npm('build')
  if (target === 'production' && !(await tools.confirm())) throw new Error('사람이 확인하지 않아 멈췄습니다. 바뀐 것은 없습니다.')

  tools.log('3/5 DB 변경')
  const database = state.config.env[target].d1_databases[0].database_name
  const remote = [database, '--env', target, '--remote']
  // CI를 켜면 wrangler가 확인을 묻지 않는다. 확인은 위에서 받았다.
  tools.wrangler(['d1', 'migrations', 'apply', ...remote], { env: { CI: 'true' } })
  if (!tools.wrangler(['d1', 'migrations', 'list', ...remote]).includes('No migrations to apply')) throw new Error('적용하지 못한 DB 변경이 남아 있어 배포하지 않았습니다.')

  tools.log('4/5 배포')
  const directory = mkdtempSync(join(tmpdir(), 'scoreboard-deploy-'))
  let deployment
  try {
    const file = join(directory, 'output.jsonl')
    tools.wrangler(['pages', 'deploy', output.replace('./', ''), '--project-name', project, '--branch', state.branch], { env: { WRANGLER_OUTPUT_FILE_PATH: file } })
    deployment = tools.readDeployment(file)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  const host = deployment && new URL(deployment.url).hostname
  if (deployment?.pages_project !== project || deployment.environment !== target || deployment.production_branch !== PRODUCTION_BRANCH || !host.endsWith('.pages.dev')) {
    throw new Error(`배포 결과가 ${target} 대상과 다릅니다. Cloudflare에서 바로 확인하세요: ${deployment?.url ?? '주소를 알 수 없음'}`)
  }

  tools.log(`5/5 동작 확인: ${deployment.url}`)
  const problems = await tools.smoke(deployment.url)
  if (problems.includes(LOGIN_WALL)) throw new Error(`배포는 됐습니다. ${LOGIN_WALL}`)
  if (problems.length > 0) {
    throw new Error(`배포는 됐지만 동작 확인에 실패했습니다. Cloudflare Pages의 이전 배포로 되돌리세요 (docs/validation/release-checklist.md).\n${problems.map((problem) => `- ${problem}`).join('\n')}`)
  }
  return deployment.url
}

if (import.meta.main) {
  try {
    console.log(`배포를 마쳤습니다: ${await deploy(process.argv[2])}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
