// 작업판. 상태마다 파일 하나를 만들며, 이미 있으면 실패하는 방식(wx)으로 써서 워커 여럿이 동시에 집어도 하나만 갖는다.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/** 같은 이름이 이미 있으면 false. */
const create = (path, value) => {
  try {
    writeFileSync(path, JSON.stringify(value, null, 2), { flag: 'wx' })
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

    /** 훅이 알려 주는 에이전트 ID에 W1, W2처럼 읽기 쉬운 이름을 붙인다. */
    worker(agentId) {
      const known = names(at('workers')).find((name) => read(at('workers', `${name}.json`)).agentId === agentId)
      if (known) return known
      for (let number = 1; ; number += 1) {
        if (!create(at('workers', `W${number}.json`), { agentId })) continue
        board.log('joined', { worker: `W${number}`, agentId })
        return `W${number}`
      }
    },
    workers: () => names(at('workers')).map((name) => ({ name, ...read(at('workers', `${name}.json`)) })),

    current: (worker) => board.tasks().find((task) => board.claim(task.id)?.worker === worker && !board.result(task.id)),

    state(task) {
      const result = board.result(task.id)
      if (result) return result.status
      if (board.claim(task.id)) return 'working'
      const before = task.after.map((id) => board.state(board.task(id)))
      if (before.includes('blocked') || before.includes('stuck')) return 'stuck'
      return before.every((state) => state === 'done') ? 'ready' : 'waiting'
    },

    /** 시작할 수 있는 작업 하나를 이 워커의 것으로 만든다. 자기가 끝낸 작업을 스스로 교차 검토하지는 않는다. */
    take(worker) {
      const ready = board.tasks().filter((task) => board.state(task) === 'ready')
      for (const task of ready) {
        if ((task.notBy ?? []).some((id) => board.result(id)?.worker === worker)) continue
        if (!create(at('claims', `${task.id}.json`), { worker, at: new Date().toISOString() })) continue
        board.log('assigned', { worker, task: task.id })
        return task
      }
      return undefined
    },

    /** 아직 도는 작업이 있으면 뒤이은 작업이 열리거나, 그 워커가 중단돼 대신 맡을 일이 생길 수 있다. */
    isRunning: () => board.tasks().some((task) => board.state(task) === 'working'),

    finish(id, result) {
      const { worker } = board.claim(id) ?? {}
      if (!worker) throw new Error(`맡은 워커가 없는 작업입니다: ${id}`)
      if (!create(at('results', `${id}.json`), { worker, at: new Date().toISOString(), ...result })) throw new Error(`이미 끝난 작업입니다: ${id}`)
      board.log(result.status, { worker, task: id, ...(result.commit && { commit: result.commit }) })
    },

    /** 중단된 작업을 다시 대기열에 넣는다. 다음 워커가 남은 변경을 알 수 있게 까닭을 작업에 적는다. */
    requeue(id, reason) {
      const { worker } = board.claim(id) ?? {}
      const task = board.task(id)
      const next = at('tasks', `.${id}.tmp`)
      writeFileSync(next, JSON.stringify({ ...task, retries: [...(task.retries ?? []), { worker, reason }] }, null, 2))
      renameSync(next, at('tasks', `${id}.json`))
      rmSync(at('results', `${id}.json`), { force: true })
      rmSync(at('claims', `${id}.json`), { force: true })
      board.log('requeued', { task: id, worker, reason })
    },
  }
  return board
}
