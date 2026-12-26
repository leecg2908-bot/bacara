// 작업 계획이 병렬로 돌려도 안전한지 확인한다. 파일을 읽거나 쓰지 않는다.

/** 범위의 한 줄. `/`나 `*`로 끝나면 그 앞부분으로 시작하는 모든 파일, 아니면 그 파일 하나다. */
const isPrefix = (pattern) => /[/*]$/.test(pattern)
const stem = (pattern) => pattern.replace(/\*$/, '')

export const covers = (pattern, file) => (isPrefix(pattern) ? file.startsWith(stem(pattern)) : file === pattern)
export const inScope = (scope, file) => scope.some((pattern) => covers(pattern, file))

function overlaps(a, b) {
  if (isPrefix(a) && isPrefix(b)) return stem(a).startsWith(stem(b)) || stem(b).startsWith(stem(a))
  return isPrefix(a) ? covers(a, b) : covers(b, a)
}

/** 이 작업보다 반드시 먼저 끝나는 작업들. 순환이 있어도 멈춘다. */
function ancestors(tasks, id, seen = new Set()) {
  for (const before of tasks.find((task) => task.id === id)?.after ?? []) {
    if (seen.has(before)) continue
    seen.add(before)
    ancestors(tasks, before, seen)
  }
  return seen
}

export function planProblems(tasks) {
  const problems = []
  const ids = new Set()
  for (const task of tasks) {
    if (!/^[A-Za-z0-9-]+$/.test(task.id ?? '')) problems.push(`작업 ID를 쓸 수 없습니다: ${task.id}`)
    if (ids.has(task.id)) problems.push(`${task.id}: 같은 ID가 두 번 있습니다.`)
    ids.add(task.id)
    for (const key of ['title', 'brief']) if (typeof task[key] !== 'string' || task[key].trim() === '') problems.push(`${task.id}: ${key}가 비었습니다.`)
    for (const key of ['scope', 'after', 'verify']) if (!Array.isArray(task[key])) problems.push(`${task.id}: ${key}는 배열이어야 합니다.`)
  }
  if (problems.length > 0) return problems

  for (const task of tasks) {
    for (const before of task.after) if (!ids.has(before)) problems.push(`${task.id}: 없는 작업 ${before}을 기다립니다.`)
    if (ancestors(tasks, task.id).has(task.id)) problems.push(`${task.id}: 서로를 기다려 시작할 수 없습니다.`)
    if (task.scope.length > 0 && task.verify.length === 0) problems.push(`${task.id}: 파일을 고치는 작업인데 완료 검증 명령이 없습니다.`)
  }
  for (const [index, a] of tasks.entries()) {
    for (const b of tasks.slice(index + 1)) {
      const shared = a.scope.filter((pattern) => b.scope.some((other) => overlaps(pattern, other)))
      if (shared.length === 0 || ancestors(tasks, a.id).has(b.id) || ancestors(tasks, b.id).has(a.id)) continue
      problems.push(`${a.id}와 ${b.id}: 동시에 같은 파일을 고칠 수 있습니다 (${shared.join(', ')}). 순서를 정하거나 범위를 나누세요.`)
    }
  }
  return problems
}

/** 어느 작업도 맡지 않은 파일. excluded는 일부러 뺀 범위와 그 까닭이다. */
export function uncovered(tasks, excluded, files) {
  const owned = [...tasks.flatMap((task) => [...task.scope, ...(task.review ?? [])]), ...Object.keys(excluded)]
  return files.filter((file) => !inScope(owned, file))
}
