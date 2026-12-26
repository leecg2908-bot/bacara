// 작업판. 상태마다 파일 하나를 만들며, 이미 있으면 실패하는 방식(link)으로 놓아 워커 여럿이 동시에 집어도 하나만 갖는다.
import { appendFileSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/** 다 쓴 파일을 제자리에 놓는다. 제자리에서 쓰면 다른 워커가 빈 파일을 읽고 훅이 죽는다. */
function place(path, value, put) {
  const draft = `${path}.${process.pid}.tmp`
  writeFileSync(draft, JSON.stringify(value, null, 2))
  try {
    put(draft, path)
  } finally {
    rmSync(draft, { force: true })
  }
}

/** 같은 이름이 이미 있으면 false. */
const create = (path, value) => {
  try {
    place(path, value, linkSync)
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

const names = (path) => readdirSync(path).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))

export function openBoard(dir) {
  const at = (...parts) => join(dir, ...parts)
  const board = {
    dir,

    create(meta, tasks) {
      for (const name of ['tasks', 'claims', 'results', 'workers']) mkdirSync(at(name), { recursive: true })
      if (!create(at('meta.json'), meta)) throw new Error(`이미 진행 중인 작업판이 있습니다: ${dir}`)
      board.addTasks(tasks)
    },

    meta: () => read(at('meta.json')),
    log: (type, data = {}) => appendFileSync(at('events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), type, ...data })}\n`),
    events: () => {
      try {
        return readFileSync(at('events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    },

    tasks: () => names(at('tasks')).map((id) => read(at('tasks', `${id}.json`))),
    task: (id) => read(at('tasks', `${id}.json`)),
    claim: (id) => read(at('claims', `${id}.json`)),
    result: (id) => read(at('results', `${id}.json`)),
    addTasks(tasks) {
      for (const task of tasks) {
        if (!create(at('tasks', `${task.id}.json`), task)) throw new Error(`이미 있는 작업입니다: ${task.id}`)
        board.log('added', { task: task.id })
      }
    },

    /**
     * 훅이 알려 주는 에이전트 ID에 W1, W2처럼 읽기 쉬운 이름을 붙인다. 같은 에이전트의 훅 둘이 동시에 처음 불러도 이름은 하나다.
     * noHook은 훅 없이 next로 일하는 워커다. agentId는 그 워커가 스스로 정한 이름이다.
     */
    worker(agentId, { noHook } = {}) {
      for (let number = 1; ; number += 1) {
        const name = `W${number}`
        const path = at('workers', `${name}.json`)
        const known = read(path)
        if (!known && create(path, { agentId, ...(noHook && { noHook }) })) {
          board.log('joined', { worker: name, agentId })
          return name
        }
        if ((known ?? read(path)).agentId === agentId) return name
      }
    },
    workers: () => names(at('workers')).map((name) => ({ name, ...read(at('workers', `${name}.json`)) })),

    current: (worker) => board.tasks().find((task) => board.claim(task.id)?.worker === worker && !board.result(task.id)),

    /**
     * 모든 작업의 상태. 작업마다 한 번만 읽는다.
     * 여러 번 읽으면 그 사이에 끝난 작업 때문에 도는 작업도 시작할 작업도 없는 것으로 보일 수 있다.
     */
    states() {
      const tasks = new Map(board.tasks().map((task) => [task.id, task]))
      const states = new Map()
      const judge = ({ id, after }) => {
        const result = board.result(id)
        if (result) return result.status
        if (board.claim(id)) return 'working'
        const before = after.map(stateOf)
        if (before.includes('blocked') || before.includes('stuck')) return 'stuck'
        return before.every((state) => state === 'done') ? 'ready' : 'waiting'
      }
      const stateOf = (id) => {
        // 리더가 작업을 더하는 중이면 선행 작업이 아직 없을 수 있다.
        if (!states.has(id)) states.set(id, tasks.has(id) ? judge(tasks.get(id)) : 'waiting')
        return states.get(id)
      }
      for (const id of tasks.keys()) stateOf(id)
      return states
    },

    /**
     * 시작할 수 있는 작업 하나를 이 워커의 것으로 만든다. 자기가 끝낸 작업을 스스로 교차 검토하지는 않는다.
     * 줄 것이 없을 때, 도는 작업이 있으면 undefined(뒤이은 작업이 열리거나 되돌아올 수 있다), 없으면 null이다.
     */
    take(worker) {
      const states = board.states()
      let isRunning = [...states.values()].includes('working')
      for (const task of board.tasks()) {
        if (states.get(task.id) !== 'ready' || (task.notBy ?? []).some((id) => board.result(id)?.worker === worker)) continue
        if (create(at('claims', `${task.id}.json`), { worker, at: new Date().toISOString() })) {
          board.log('assigned', { worker, task: task.id })
          return task
        }
        // 방금 다른 워커가 집었다.
        isRunning = true
      }
      return isRunning ? undefined : null
    },

    /**
     * 작업을 끝내려는 쪽이 지금 맡은 워커가 맞는지 본다. 훅이 있는 워커는 훅이 이미 확인했다.
     * 훅이 없는 워커는 스스로 밝힌 이름(as)으로 가린다. 되돌려진 줄 모르는 예전 워커가 새 워커의 작업을 끝내지 못하게 한다.
     */
    checkCaller(id, as) {
      const { worker } = board.claim(id) ?? {}
      const { agentId, noHook } = board.workers().find(({ name }) => name === worker) ?? {}
      if (as === undefined && noHook) throw new Error(`누가 끝내는지 밝히세요: --as <next에 쓴 이름>`)
      if (as !== undefined && as !== agentId) throw new Error(`${as}가 지금 맡은 작업이 아닙니다: ${id}. 되돌려졌을 수 있으니 고치던 것을 멈추고 next를 부르세요.`)
    },

    /** 이 배정이 아직 그대로인지. 되돌려져 다른 워커가 맡았으면 false. */
    holds(id, held) {
      const claim = board.claim(id)
      return claim !== undefined && claim.worker === held.worker && claim.at === held.at
    },

    /** held는 일을 시작할 때의 배정이다. 그사이 되돌려진 작업을 예전 워커가 끝난 것으로 만들지 못하게 한다. */
    finish(id, result, held = board.claim(id)) {
      if (!held) throw new Error(`맡은 워커가 없는 작업입니다: ${id}`)
      const returned = () => new Error(`되돌려져 더는 맡지 않은 작업입니다: ${id}`)
      if (!board.holds(id, held)) throw returned()
      const { worker } = held
      const path = at('results', `${id}.json`)
      if (!create(path, { worker, at: new Date().toISOString(), ...result })) throw new Error(`이미 끝난 작업입니다: ${id}`)
      // 바로 위에서 확인한 뒤에 되돌려졌을 수 있다. requeue는 배정부터 지운다.
      if (!board.holds(id, held)) {
        rmSync(path, { force: true })
        throw returned()
      }
      board.log(result.status, { worker, task: id, ...(result.commit && { commit: result.commit }) })
    },

    /** 중단된 작업을 다시 대기열에 넣는다. 다음 워커가 남은 변경을 알 수 있게 까닭을 작업에 적는다. */
    requeue(id, reason) {
      const { worker } = board.claim(id) ?? {}
      const task = board.task(id)
      place(at('tasks', `${id}.json`), { ...task, retries: [...(task.retries ?? []), { worker, reason }] }, renameSync)
      rmSync(at('claims', `${id}.json`), { force: true })
      rmSync(at('results', `${id}.json`), { force: true })
      board.log('requeued', { task: id, worker, reason })
    },
  }
  return board
}
