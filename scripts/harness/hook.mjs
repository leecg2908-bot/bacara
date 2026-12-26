// .claude/agents/harness-worker.md의 훅이 부른다. 입력은 표준 입력의 JSON, 답은 표준 출력의 JSON이다.
// 사용법: node scripts/harness/hook.mjs stop|failure|guard
import { isAbsolute, relative, resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { assign } from './assign.mjs'
import { openBoard } from './board.mjs'
import { briefFor, submitHelp } from './brief.mjs'
import { inScope } from './plan.mjs'
import { wakeAll } from './signal.mjs'

/** 맡은 작업을 제출하지 않은 채 이만큼 멈추면 막힌 것으로 보고 다른 작업을 준다. */
const MAX_NUDGES = 3
/** 정의 파일의 훅 제한 시간(3,600초)보다 짧아야 스스로 끝낸다. */
const WAIT_MS = 55 * 60_000

const keepGoing = (reason) => ({ decision: 'block', reason })
const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[하네스] ${reason}` } })

/** 워커가 멈추는 순간: 하던 일이 남았으면 잇게 하고, 끝났으면 다음 작업을 준다. 줄 일이 없으면 생길 때까지 재운다. */
export async function onStop(board, agentId, root, waitMs = WAIT_MS) {
  const worker = board.worker(agentId)
  const current = board.current(worker)
  if (current) {
    const nudges = board.events().filter((event) => event.type === 'nudged' && event.worker === worker && event.task === current.id).length
    if (nudges < MAX_NUDGES) {
      board.log('nudged', { worker, task: current.id })
      return keepGoing(`[하네스] 작업 ${current.id}(${current.title})을 아직 제출하지 않았습니다. 이어서 끝내세요.\n\n${submitHelp(current)}`)
    }
    board.finish(current.id, { status: 'blocked', summary: `제출하지 않고 ${MAX_NUDGES + 1}번 멈춤` })
    await wakeAll(board.dir)
  }

  const task = await assign(board, worker, waitMs)
  return task ? keepGoing(briefFor(board, task, root)) : undefined
}

/** API 오류로 끊긴 워커의 작업을 대기열로 돌려 쉬는 워커가 바로 맡게 한다. */
export async function onFailure(board, agentId, error) {
  const worker = board.worker(agentId)
  const current = board.current(worker)
  board.log('failed', { worker, error })
  if (!current) return
  board.requeue(current.id, `API 오류 ${error}`)
  await wakeAll(board.dir)
}

const GIT_WRITE = /\bgit\b(?:\s+-\S+(?:\s+[^-\s]\S*)?)*?\s+(?:add|commit|push|pull|checkout|switch|restore|reset|stash|rebase|merge|clean|cherry-pick|revert)\b/
const OUTWARD = /\bgh\s|\bwrangler\b.*(?:\bdeploy\b(?!.*--dry-run)|--remote)|\brelease:deploy\b|deploy-pages/
const INSTALL = /\bnpm\s+(?:ci|i|install|uninstall|update)\b/
const HEAVY = /\bnpm\s+(?:run\s+)?(?:test|check|build|test:e2e|test:coverage|android:\w+)(?=\s|$)|\bplaywright\s+test\b|gradlew/
const LEADER_ONLY = /harness\/cli\.mjs\s+(?:init|add|next|release|requeue)\b/

/** 실수로 다른 워커의 일을 망치지 않게 막는 난간이다. 보안 경계가 아니다. */
export function guard(board, worker, root, { tool_name: tool, tool_input: input, scratchpad_dir: scratchpad }) {
  const task = board.current(worker)
  if (tool === 'Bash') {
    const command = input.command ?? ''
    if (!command.trimStart().startsWith(`cd ${root}`)) return deny(`명령을 \`cd ${root} && \`로 시작하세요. 다른 체크아웃에서는 다른 에이전트가 일하고 있습니다.`)
    if (GIT_WRITE.test(command)) return deny('git 상태를 바꾸지 마세요. 커밋은 submit이 하고, 되돌릴 때는 파일을 직접 고칩니다.')
    if (OUTWARD.test(command)) return deny('배포하거나 원격 저장소를 바꾸는 명령은 쓸 수 없습니다.')
    if (INSTALL.test(command)) return deny('의존성은 모두 설치돼 있습니다. 바꿔야 하면 block으로 알리세요.')
    if (LEADER_ONLY.test(command)) return deny('리더나 훅이 없는 도구만 쓰는 명령입니다. 다음 작업은 답을 끝내면 훅이 줍니다.')
    const target = /harness\/cli\.mjs\s+(?:submit|block)\s+(\S+)/.exec(command)?.[1]
    if (target && target !== task?.id) return deny(`맡은 작업은 ${task?.id ?? '없음'}입니다. ${target}을 제출할 수 없습니다.`)
    if (!task?.heavy && HEAVY.test(command)) return deny('전체 검사는 리더가 통합할 때 돌립니다. 필요한 시험 파일만 `npx vitest run <파일> --maxWorkers=1`로 돌리세요.')
    if (/\bvitest\b/.test(command) && !/--maxWorkers=1\b/.test(command)) return deny('워커 여럿이 함께 돌리므로 vitest에 `--maxWorkers=1`을 붙이세요.')
    return undefined
  }

  const path = resolve(root, input.file_path ?? input.notebook_path ?? '')
  if (scratchpad && isInside(scratchpad, path)) return undefined
  if (!isInside(root, path)) return deny(`${root} 밖의 파일은 고칠 수 없습니다.`)
  if (!task) return deny('맡은 작업이 없습니다. 답을 끝내면 다음 작업이 배정됩니다.')
  if (inScope(board.meta().frozen ?? [], relative(root, path))) return deny(`${relative(root, path)}은 다른 에이전트가 고치고 있어 아무도 고칠 수 없습니다. 고칠 까닭이 있으면 --followup으로 적으세요.`)
  if (inScope(task.scope, relative(root, path))) return undefined
  return deny(`${relative(root, path)}은 작업 ${task.id}의 범위 밖입니다. 고칠 까닭이 있으면 제출할 때 --followup으로 적으세요.`)
}

function isInside(folder, path) {
  const inner = relative(folder, path)
  return inner !== '' && !inner.startsWith('..') && !isAbsolute(inner)
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '../..')
  const board = openBoard(resolve(root, '.harness'))
  const input = JSON.parse(await text(process.stdin))
  // 작업판이 없거나 하위 에이전트가 아니면 끼어들지 않는다.
  if (board.meta() && input.agent_id) {
    const [event] = process.argv.slice(2)
    let answer
    if (event === 'stop') answer = await onStop(board, input.agent_id, root)
    else if (event === 'failure') answer = await onFailure(board, input.agent_id, input.error ?? 'unknown')
    else if (event === 'guard') answer = guard(board, board.worker(input.agent_id), root, input)
    if (answer) console.log(JSON.stringify(answer))
  }
}
