// 하네스 명령. 사용법은 scripts/harness/README.md에 있다.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assign } from './assign.mjs'
import { openBoard } from './board.mjs'
import { briefFor, submitHelp } from './brief.mjs'
import { inScope, planProblems, uncovered } from './plan.mjs'
import { wakeAll } from './signal.mjs'

/** 도구가 명령 하나를 기다려 주는 시간(10분)보다 짧게 잡는다. */
const NEXT_WAIT_MS = 9 * 60_000
const STATES = { ready: '대기', waiting: '선행 대기', working: '진행', done: '완료', blocked: '막힘', stuck: '선행 막힘' }

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function changedFiles(root) {
  const entries = git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames').split('\0').filter(Boolean)
  return entries.map((entry) => entry.slice(3))
}

/** 워커 여럿이 같은 저장소에 커밋한다. 다른 커밋이 색인을 잡고 있으면 잠시 뒤 다시 한다. */
function withIndex(action) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return action()
    } catch (error) {
      if (attempt === 20 || !String(error.stderr).includes('index.lock')) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    }
  }
}

/** 워커의 말이 아니라 여기서 돌린 검증으로 완료를 판정한다. */
export async function submit(board, root, id, { message, summary, followup = [], as }) {
  const task = board.task(id)
  const claim = board.claim(id)
  if (!task || !claim || board.result(id)) throw new Error(`지금 진행 중인 작업이 아닙니다: ${id}`)
  board.checkCaller(id, as)
  if (!summary) throw new Error('--summary가 필요합니다.')

  const { prelude, trailer, frozen = [] } = board.meta()
  const changed = changedFiles(root)
  const mine = changed.filter((file) => inScope(task.scope, file))
  const taken = mine.filter((file) => inScope(frozen, file))
  if (taken.length > 0) throw new Error(`다른 에이전트가 고치는 파일입니다. 되돌리고 --followup으로 적으세요: ${taken.join(', ')}`)
  if (mine.length > 0 && !message) throw new Error('고친 파일이 있으면 --message가 필요합니다.')
  const states = board.states()
  const active = board.tasks().filter((other) => states.get(other.id) === 'working')
  const strays = changed.filter((file) => !active.some((other) => inScope(other.scope, file)))
  if (strays.length > 0) board.log('stray', { task: id, files: strays })

  const code = mine.filter((file) => /\.(?:[cm]?js|tsx?)$/.test(file) && existsSync(join(root, file)))
  const checks = [...(code.length > 0 ? [`npx eslint --no-warn-ignored ${code.map((file) => `'${file}'`).join(' ')}`] : []), ...task.verify]
  for (const name of checks) {
    const { status, stdout, stderr } = spawnSync([prelude, name].filter(Boolean).join(' && '), { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
    if (status === 0) continue
    board.log('rejected', { task: id, check: name })
    throw new Error(`완료 검증 실패: ${name}\n${`${stdout}\n${stderr}`.trim().slice(-4000)}`)
  }

  // 검증하는 몇 분 사이에 리더가 되돌려 다른 워커가 맡았을 수 있다.
  if (!board.holds(id, claim) || board.result(id)) throw new Error(`검증하는 사이에 되돌려졌거나 끝난 작업입니다. 커밋하지 않았습니다: ${id}`)

  let commit, files = []
  if (mine.length > 0) {
    // `[id].ts` 같은 이름이 다른 파일과 맞는 무늬로 읽히지 않게 한다.
    const exact = (...args) => git(root, '--literal-pathspecs', ...args)
    withIndex(() => exact('add', '--all', '--', ...mine))
    files = exact('diff', '--cached', '--name-only', '--no-renames', '-z', '--', ...mine).split('\0').filter(Boolean)
    if (files.length > 0) {
      withIndex(() => exact('commit', '--quiet', '--only', '-m', message, ...(trailer ? ['-m', trailer] : []), '--', ...files))
      commit = exact('log', '-1', '--format=%h', '--', ...files).trim()
    }
  }
  board.finish(id, { status: 'done', summary, followup, ...(commit && { commit, files }) }, claim)
  await wakeAll(board.dir)
  return { commit, files }
}

/** 훅을 쓸 수 없는 에이전트가 스스로 다음 작업을 받는다. 받는 규칙과 기다리는 방식은 훅과 같다. */
export async function next(board, root, name, waitMs = NEXT_WAIT_MS) {
  if (!name) throw new Error('워커 이름이 필요합니다.')
  const worker = board.worker(name, { noHook: true })
  const current = board.current(worker)
  if (current) throw new Error(`작업 ${current.id}(${current.title})을 아직 제출하지 않았습니다.\n${submitHelp(current, name)}`)
  const task = await assign(board, worker, waitMs)
  if (task) return briefFor(board, task, root, name)
  return task === null ? '남은 작업이 없습니다. 답을 끝내세요.' : '아직 줄 작업이 없습니다. next를 다시 부르세요.'
}

export function statusText(board) {
  const states = board.states()
  const tasks = board.tasks().map((task) => ({ task, state: states.get(task.id), worker: (board.result(task.id) ?? board.claim(task.id))?.worker }))
  const counts = Object.entries(STATES).map(([state, name]) => `${name} ${tasks.filter((entry) => entry.state === state).length}`)
  const rows = tasks.map(({ task, state, worker }) => `${task.id.padEnd(5)} ${STATES[state]}${worker ? ` ${worker}` : ''}${board.result(task.id)?.commit ? ` ${board.result(task.id).commit}` : ''}  ${task.title}`)
  const last = new Map()
  for (const event of board.events()) if (event.worker) last.set(event.worker, `${event.type}${event.task ? ` ${event.task}` : ''} (${event.at.slice(11, 19)}Z)`)
  return [counts.join(' · '), ...rows, '', ...board.workers().map(({ name }) => `${name}: ${last.get(name)}`)].join('\n')
}

async function main(root) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { message: { type: 'string' }, summary: { type: 'string' }, reason: { type: 'string' }, as: { type: 'string' }, followup: { type: 'string', multiple: true } },
  })
  const [command, target] = positionals
  const board = openBoard(join(root, '.harness'))
  const plan = () => {
    const { tasks, excluded = {}, ...meta } = JSON.parse(readFileSync(resolve(target), 'utf8'))
    return { tasks, excluded, meta }
  }
  const mustPlan = (tasks) => {
    const problems = planProblems(tasks)
    if (problems.length > 0) throw new Error(`계획을 쓸 수 없습니다.\n${problems.map((problem) => `- ${problem}`).join('\n')}`)
  }

  if (command === 'check' || command === 'init') {
    const { tasks, excluded, meta } = plan()
    mustPlan(tasks)
    const missing = uncovered(tasks, excluded, git(root, 'ls-files', '-z').split('\0').filter(Boolean))
    if (missing.length > 0) throw new Error(`어느 작업도 맡지 않은 파일이 있습니다. 작업에 넣거나 excluded에 까닭을 적으세요.\n${missing.map((file) => `- ${file}`).join('\n')}`)
    if (command === 'init') board.create({ ...meta, excluded, base: git(root, 'rev-parse', 'HEAD').trim() }, tasks)
    return `작업 ${tasks.length}개: 범위 겹침, 순환, 빠진 파일 없음`
  }
  if (!board.meta()) throw new Error('작업판이 없습니다. 먼저 init을 하세요.')
  if (command === 'submit') {
    const { commit, files } = await submit(board, root, target, values)
    return `${target} 완료${commit ? ` (커밋 ${commit}, 파일 ${files.length}개)` : ' (고친 파일 없음)'}. 답을 짧게 끝내면 훅이 다음 작업을 줍니다. 훅이 없는 워커는 next를 부르세요.`
  }
  if (command === 'status') return statusText(board)
  if (command === 'next') return next(board, root, target)
  if (command === 'add') {
    const { tasks } = plan()
    mustPlan([...board.tasks(), ...tasks])
    board.addTasks(tasks)
  } else if (command === 'block') {
    if (!values.reason) throw new Error('--reason이 필요합니다.')
    board.checkCaller(target, values.as)
    board.finish(target, { status: 'blocked', summary: values.reason })
  } else if (command === 'requeue' || command === 'release') {
    const id = command === 'release' ? board.current(target)?.id : target
    if (!id || !board.task(id)) throw new Error(`되돌릴 작업이 없습니다: ${target}`)
    board.requeue(id, values.reason ?? '리더가 되돌림')
  } else throw new Error('사용법: node scripts/harness/cli.mjs check|init|add <계획.json> | status | next <워커> | submit|block|requeue <작업> | release <워커>')
  return `${command} ${target}: 쉬던 워커 ${await wakeAll(board.dir)}명을 깨웠습니다.`
}

if (import.meta.main) {
  try {
    console.log(await main(resolve(import.meta.dirname, '../..')))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
