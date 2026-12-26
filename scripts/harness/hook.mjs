// .claude/agents/harness-worker.md의 훅이 부른다. 입력은 표준 입력의 JSON, 답은 표준 출력의 JSON이다.
// 사용법: node scripts/harness/hook.mjs stop|failure|guard
import { execFileSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { assign } from './assign.mjs'
import { openBoard } from './board.mjs'
import { briefFor, submitHelp } from './brief.mjs'
import { commandProblem, isInside } from './commands.mjs'
import { inScope } from './plan.mjs'
import { wakeAll } from './signal.mjs'

/** 맡은 작업을 제출하지 않은 채 이만큼 멈추면 막힌 것으로 보고 다른 작업을 준다. */
const MAX_NUDGES = 3
/** Claude Code는 하위 에이전트가 600초 동안 움직이지 않으면 멈춘 것으로 보고 끝낸다. 그 전에 한 번 깨웠다가 다시 재운다. */
const WAIT_MS = 8 * 60_000

const keepGoing = (reason) => ({ decision: 'block', reason })
const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[하네스] ${reason}` } })

/** 워커가 멈추는 순간: 하던 일이 남았으면 잇게 하고, 끝났으면 다음 작업을 준다. 줄 일이 없으면 생길 때까지 재운다. */
export async function onStop(board, agentId, root, waitMs = WAIT_MS) {
  const worker = board.worker(agentId)
  const current = board.current(worker)
  if (current) {
    // 되돌아온 작업을 다시 맡았으면 재촉도 처음부터 센다.
    const events = board.events().filter((event) => event.task === current.id)
    const nudges = events.slice(events.findLastIndex((event) => event.type === 'assigned') + 1).filter((event) => event.type === 'nudged').length
    if (nudges < MAX_NUDGES) {
      board.log('nudged', { worker, task: current.id })
      return keepGoing(`[하네스] 작업 ${current.id}(${current.title})을 아직 제출하지 않았습니다. 이어서 끝내세요.\n\n${submitHelp(current)}`)
    }
    board.finish(current.id, { status: 'blocked', summary: `제출하지 않고 ${MAX_NUDGES + 1}번 멈춤` })
    await wakeAll(board.dir)
  }

  const task = await assign(board, worker, waitMs)
  if (task) return keepGoing(briefFor(board, task, root))
  if (task === null) return undefined
  // 도구를 한 번 부르게 해야 연속으로 이어 하게 한 횟수(최대 8번)가 처음으로 돌아간다.
  return keepGoing('[하네스] 아직 줄 작업이 없습니다. Bash로 `true`를 한 번 실행한 뒤 "대기"라고만 답하세요. 다른 워커가 끝내면 바로 작업을 줍니다.')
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

/** 실수로 다른 워커의 일을 망치지 않게 막는 난간이다. 보안 경계가 아니다. */
export function guard(board, worker, root, { tool_name: tool, tool_input: input, cwd, scratchpad_dir: scratchpad }) {
  const task = board.current(worker)
  if (tool === 'Bash') {
    const problem = commandProblem(input.command ?? '', { root, cwd, scratchpad, task })
    return problem && deny(problem)
  }

  const path = resolve(root, input.file_path ?? input.notebook_path ?? '')
  if (scratchpad && isInside(scratchpad, path)) return undefined
  if (!isInside(root, path)) return deny(`${root} 밖의 파일은 고칠 수 없습니다.`)
  if (!task) return deny('맡은 작업이 없습니다. 답을 끝내면 다음 작업이 배정됩니다.')
  if (inScope(board.meta().frozen ?? [], relative(root, path))) return deny(`${relative(root, path)}은 다른 에이전트가 고치고 있어 아무도 고칠 수 없습니다. 고칠 까닭이 있으면 --followup으로 적으세요.`)
  if (inScope(task.scope, relative(root, path))) return undefined
  return deny(`${relative(root, path)}은 작업 ${task.id}의 범위 밖입니다. 고칠 까닭이 있으면 제출할 때 --followup으로 적으세요.`)
}

/** 훅은 세션을 연 폴더의 파일로 돌지만 워커는 다른 워크트리에서 일할 수 있다. 워커가 있는 체크아웃의 작업판을 쓴다. */
function checkoutOf(cwd) {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd()
  } catch {
    return undefined
  }
}

if (import.meta.main) {
  const input = JSON.parse(await text(process.stdin))
  const root = (input.cwd && checkoutOf(input.cwd)) ?? resolve(import.meta.dirname, '../..')
  const board = openBoard(resolve(root, '.harness'))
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
