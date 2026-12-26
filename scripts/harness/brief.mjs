// 워커에게 건네는 글.
import { join, relative } from 'node:path'
import { inScope } from './plan.mjs'

/** 하네스를 고치는 작업이 있으면 사본에서 돌린다. 그때는 사본의 명령을 알려 준다. */
const CLI = relative(join(import.meta.dirname, '../..'), join(import.meta.dirname, 'cli.mjs'))

const list = (items) => items.map((item) => `- ${item}`).join('\n')

export function briefFor(board, task, root, as) {
  const { prelude, frozen = [] } = board.meta()
  const enter = [`cd ${root}`, prelude].filter(Boolean).join(' && ')
  const taken = frozen.filter((file) => inScope([...task.scope, ...(task.review ?? [])], file))
  const parts = [
    `[하네스] 작업 ${task.id}: ${task.title}`,
    `Bash 명령은 매번 이렇게 시작하세요: ${enter} && ...`,
    task.brief,
    task.review?.length > 0 && `읽고 살필 범위:\n${list(task.review)}`,
    task.scope.length > 0 ? `고칠 수 있는 파일 (이 밖은 훅이 막습니다):\n${list(task.scope)}` : '읽기 전용 작업입니다. 저장소 파일을 고치지 마세요.',
    taken.length > 0 && `다른 에이전트가 지금 고치고 있어 손대면 안 되는 파일 (찾은 문제는 --followup으로):\n${list(taken)}`,
    task.verify.length > 0 && `제출할 때 하네스가 직접 돌려 완료를 판정하는 명령:\n${list(task.verify)}`,
  ]
  for (const id of task.after) {
    const { worker, commit, summary } = board.result(id) ?? {}
    parts.push(`먼저 끝난 작업 ${id} (${worker}${commit ? `, 커밋 ${commit}` : ', 커밋 없음'}):\n${summary}`)
  }
  for (const { worker, reason } of task.retries ?? []) {
    parts.push(`${worker ?? '이전 워커'}가 하다가 되돌아온 작업입니다 (${reason}). 고치다 만 파일이 남아 있을 수 있으니 \`git diff\`로 먼저 확인하세요.`)
  }
  parts.push(submitHelp(task, as))
  return parts.filter(Boolean).join('\n\n')
}

/** as는 훅이 없는 워커의 이름이다. */
export function submitHelp(task, as) {
  const by = as ? ` --as '${as}'` : ''
  return [
    `끝나면: node ${CLI} submit ${task.id}${by} --message "fix(영역): 영어 커밋 제목" --summary "무엇을 확인했고 무엇을 고쳤는지" [--followup "범위 밖에서 찾은 것"]... (Bash timeout 600000)`,
    `할 수 없으면: node ${CLI} block ${task.id}${by} --reason "까닭"`,
  ].join('\n')
}
