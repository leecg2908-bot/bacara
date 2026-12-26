import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openBoard } from './board.mjs'
import { next, statusText, submit } from './cli.mjs'
import { guard, onFailure, onStop } from './hook.mjs'

const task = (id, change = {}) => ({ id, title: `${id} 제목`, brief: `${id} 할 일`, scope: [`src/${id}/`], after: [], verify: ['true'], ...change })
const done = (board, id) => board.finish(id, { status: 'done', summary: `${id} 요약` })

let root, board
const start = (...tasks) => board.create({ goal: '시험', frozen: ['src/T1/taken.ts'] }, tasks)
const stop = (agent, wait = 5_000) => onStop(board, agent, root, wait)
/** 훅이 기다리기 시작했음을 작업판의 기록으로 확인한다. */
const idle = (count = 1) => expect.poll(() => board.events().filter((event) => event.type === 'idle').length).toBe(count)

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-test-')))
  board = openBoard(join(root, '.harness'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('워커가 멈출 때', () => {
  it('처음 멈추면 첫 작업을, 제출하고 멈추면 다음 작업을 받는다', async () => {
    start(task('T1'), task('T2'))
    expect(await stop('a')).toMatchObject({ decision: 'block', reason: expect.stringContaining('작업 T1') })
    done(board, 'T1')
    expect((await stop('a')).reason).toContain('작업 T2')
    done(board, 'T2')
    expect(await stop('a')).toBeUndefined()
    expect(board.events().at(-1)).toMatchObject({ type: 'left', reason: '남은 작업 없음' })
  })

  it('여럿이 한꺼번에 멈춰도 한 작업은 한 워커만 받는다', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `T${index + 1}`)
    start(...ids.map((id) => task(id)))
    const answers = await Promise.all(ids.map((id) => stop(`agent-${id}`)))
    expect(new Set(answers.map(({ reason }) => /작업 (T\d+)/.exec(reason)[1])).size).toBe(10)
  })

  it('제출하지 않고 멈추면 하던 작업을 잇게 한다. 거듭되면 막힌 작업으로 넘기고 다음을 준다', async () => {
    start(task('T1'), task('T2'))
    await stop('a')
    for (let count = 0; count < 3; count += 1) expect((await stop('a')).reason).toContain('T1(T1 제목)을 아직 제출하지')
    expect((await stop('a')).reason).toContain('작업 T2')
    expect(board.result('T1')).toMatchObject({ status: 'blocked' })
  })

  it('선행 작업이 끝날 때까지 자다가 다른 워커가 제출하는 순간 이어받는다', async () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    start(task('T1'), task('T2', { after: ['T1'] }))
    await stop('a')
    const waiting = stop('b')
    await idle()
    await submit(board, root, 'T1', { summary: '원인은 반올림이었다' })
    const { reason } = await waiting
    expect(reason).toContain('작업 T2')
    expect(reason).toContain('원인은 반올림이었다')
  })

  it('API 오류로 끊긴 워커의 작업은 자던 워커가 바로 맡는다', async () => {
    start(task('T1'))
    await stop('a')
    const waiting = stop('b')
    await idle()
    await onFailure(board, 'a', 'server_error')
    expect((await waiting).reason).toMatch(/작업 T1[\s\S]*W1가 하다가 되돌아온 작업입니다 \(API 오류 server_error\)/)
  })

  it('마지막 작업이 끝나면 자던 워커가 모두 풀려난다', async () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    start(task('T1'))
    await stop('a')
    const waiting = [stop('b'), stop('c')]
    await idle(2)
    await submit(board, root, 'T1', { summary: '끝' })
    expect(await Promise.all(waiting)).toEqual([undefined, undefined])
  })

  it('선행 작업이 막히면 뒤의 작업도 기다리지 않는다', async () => {
    start(task('T1'), task('T2', { after: ['T1'] }), task('T3', { after: ['T2'] }))
    await stop('a')
    board.finish('T1', { status: 'blocked', summary: '못 함' })
    expect(await stop('a')).toBeUndefined()
    expect(statusText(board)).toContain('선행 막힘 2')
  })

  it('기다리는 시간이 다하면 기록을 남기고 멈춘다', async () => {
    start(task('T1'))
    await stop('a')
    expect(await stop('b', 50)).toBeUndefined()
    expect(board.events().at(-1)).toMatchObject({ type: 'left', worker: 'W2', reason: '기다리는 시간 초과' })
  })

  it('자기가 고친 것을 스스로 교차 검토하지 않는다', async () => {
    start(task('T1'), task('T2', { after: ['T1'], notBy: ['T1'], scope: [], verify: [] }))
    await stop('a')
    done(board, 'T1')
    expect(await stop('a')).toBeUndefined()
    expect((await stop('b')).reason).toContain('작업 T2')
  })
})

describe('훅이 없는 워커', () => {
  it('next로 작업을 받고, 제출하기 전에는 다음 것을 받지 못한다', async () => {
    start(task('T1'), task('T2', { after: ['T1'] }))
    expect(await next(board, root, 'agy')).toContain('작업 T1')
    await expect(next(board, root, 'agy')).rejects.toThrow('아직 제출하지 않았습니다')
    done(board, 'T1')
    expect(await next(board, root, 'agy')).toContain('작업 T2')
    done(board, 'T2')
    expect(await next(board, root, 'agy')).toContain('남은 작업이 없습니다')
  })

  it('훅으로 도는 워커와 같은 작업판을 나눠 쓴다', async () => {
    start(task('T1'), task('T2'))
    expect((await stop('a')).reason).toContain('작업 T1')
    expect(await next(board, root, 'agy')).toContain('작업 T2')
    expect(await next(openBoard(board.dir), root, 'codex', 50)).toContain('다시 부르세요')
  })
})

describe('도구를 쓰기 전', () => {
  const edit = (path, extra) => guard(board, 'W1', root, { tool_name: 'Edit', tool_input: { file_path: path }, ...extra })
  const bash = (command, worker = 'W1') => guard(board, worker, root, { tool_name: 'Bash', tool_input: { command: `cd ${root} && ${command}` } })
  const why = (answer) => answer?.hookSpecificOutput.permissionDecisionReason

  beforeEach(async () => {
    start(task('T1'), task('T2', { heavy: true }))
    await stop('a')
    await stop('b')
  })

  it('맡은 범위의 파일만 고치게 한다', () => {
    expect(edit(join(root, 'src/T1/a.ts'))).toBeUndefined()
    expect(edit('src/T1/a.ts')).toBeUndefined()
    expect(why(edit(join(root, 'src/T2/a.ts')))).toContain('범위 밖')
    expect(why(edit(join(root, 'src/T1/../T2/a.ts')))).toContain('범위 밖')
    expect(why(edit('/etc/hosts'))).toContain('밖의 파일')
    expect(why(edit('src/T1/taken.ts'))).toContain('다른 에이전트가 고치고')
  })

  it('임시 폴더에는 쓸 수 있다', () => expect(edit('/tmp/pad/a.mjs', { scratchpad_dir: '/tmp/pad' })).toBeUndefined())

  it('작업을 제출한 뒤에는 고치지 못한다', () => {
    done(board, 'T1')
    expect(why(edit(join(root, 'src/T1/a.ts')))).toContain('맡은 작업이 없습니다')
  })

  it.each(['git status --short', 'git diff HEAD~1 -- src', 'git log --grep "commit"', 'npx vitest run a.test.ts --maxWorkers=1', 'node scripts/harness/cli.mjs submit T1 --summary "끝"', 'npx tsc -b'])(
    '읽거나 자기 일을 하는 명령은 둔다: %s',
    (command) => expect(why(bash(command))).toBeUndefined(),
  )

  it.each([
    ['git commit -am x', 'git 상태'],
    [`git -C /repo push origin main`, 'git 상태'],
    ['git stash', 'git 상태'],
    ['npm ci', '의존성'],
    ['npm test', '전체 검사'],
    ['npm run check', '전체 검사'],
    ['npx vitest run a.test.ts', 'maxWorkers'],
    ['npx wrangler d1 execute DB --remote', '배포'],
    ['gh pr create', '배포'],
    ['node scripts/harness/cli.mjs submit T2 --summary x', '맡은 작업은 T1'],
    ['node scripts/harness/cli.mjs requeue T2', '리더나'],
    ['node scripts/harness/cli.mjs next W9', '리더나'],
  ])('다른 워커나 저장소 밖에 영향을 주는 명령은 막는다: %s', (command, reason) => expect(why(bash(command))).toContain(reason))

  it('무거운 검사는 허락한 작업에서만 돌린다', () => expect(bash('npm run android:check', 'W2')).toBeUndefined())

  it('다른 체크아웃에서 명령을 돌리지 못한다', () => {
    expect(why(guard(board, 'W1', root, { tool_name: 'Bash', tool_input: { command: 'ls' } }))).toContain(root)
  })
})

describe('제출', () => {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  const write = (path, content) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }

  beforeEach(async () => {
    git('init', '-q')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'test')
    write('.gitignore', '.harness/\n')
    git('add', '.')
    git('commit', '-qm', 'init')
    board.create({ goal: '시험', frozen: ['src/T1/taken.ts'], trailer: 'Co-Authored-By: test <test@example.com>' }, [task('T1', { verify: ['test "$(cat src/T1/a.txt)" = 고침'] }), task('T2')])
    await stop('a')
    await stop('b')
  })

  it('검증이 실패하면 커밋하지 않고 작업도 끝나지 않는다', async () => {
    write('src/T1/a.txt', '틀림')
    await expect(submit(board, root, 'T1', { message: 'fix: a', summary: '고쳤다고 주장' })).rejects.toThrow('완료 검증 실패')
    expect(board.result('T1')).toBeUndefined()
    expect(git('log', '--oneline').trim().split('\n')).toHaveLength(1)
  })

  it('자기 범위의 파일만 커밋하고 다른 워커의 변경은 그대로 둔다', async () => {
    write('src/T1/a.txt', '고침')
    write('src/T2/b.txt', '고치는 중')
    write('stray.txt', '주인 없음')
    const { commit } = await submit(board, root, 'T1', { message: 'fix: a', summary: '고침' })
    expect(git('show', '--name-only', '--format=%B', commit)).toMatch(/^fix: a\n\nCo-Authored-By: test[\s\S]*\nsrc\/T1\/a\.txt\n$/)
    expect(git('status', '--porcelain', '-uall').trim().split('\n').sort()).toEqual(['?? src/T2/b.txt', '?? stray.txt'])
    expect(board.events().find((event) => event.type === 'stray')).toMatchObject({ files: ['stray.txt'] })
  })

  it('다른 에이전트가 고치는 파일을 건드렸으면 커밋하지 않는다', async () => {
    write('src/T1/a.txt', '고침')
    write('src/T1/taken.ts', '')
    await expect(submit(board, root, 'T1', { message: 'fix: a', summary: '고침' })).rejects.toThrow('src/T1/taken.ts')
    expect(board.result('T1')).toBeUndefined()
  })

  it('이미 끝났거나 맡지 않은 작업은 제출할 수 없다', async () => {
    await submit(board, root, 'T2', { summary: '고칠 것 없음' })
    await expect(submit(board, root, 'T2', { summary: '또' })).rejects.toThrow('진행 중인 작업이 아닙니다')
    await expect(submit(board, root, 'T9', { summary: '없음' })).rejects.toThrow('진행 중인 작업이 아닙니다')
  })
})

describe('훅 프로그램', () => {
  const run = (event, input) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [join(root, 'scripts/harness/hook.mjs'), event])
      let output = ''
      child.stdout.on('data', (chunk) => (output += chunk))
      child.on('close', (code) => resolve({ code, answer: output && JSON.parse(output) }))
      child.stdin.end(JSON.stringify(input))
    })

  beforeEach(() => cpSync(import.meta.dirname, join(root, 'scripts/harness'), { recursive: true }))

  it('표준 입력의 에이전트에게 작업을 주고, 범위 밖 편집을 막는다', async () => {
    start(task('T1'))
    expect(await run('stop', { agent_id: 'a' })).toMatchObject({ code: 0, answer: { decision: 'block', reason: expect.stringContaining('작업 T1') } })
    const input = { agent_id: 'a', tool_name: 'Write', tool_input: { file_path: join(root, 'src/T2/a.ts') } }
    expect(await run('guard', input)).toMatchObject({ code: 0, answer: { hookSpecificOutput: { permissionDecision: 'deny' } } })
  })

  it('작업판이 없거나 하위 에이전트가 아니면 끼어들지 않는다', async () => {
    expect(await run('stop', { agent_id: 'a' })).toEqual({ code: 0, answer: '' })
    start(task('T1'))
    expect(await run('stop', {})).toEqual({ code: 0, answer: '' })
  })

  it('워커 정의 파일이 세 가지 훅을 모두 부른다', () => {
    const definition = readFileSync(join(import.meta.dirname, '../../.claude/agents/harness-worker.md'), 'utf8')
    for (const [event, argument] of [['Stop', 'stop'], ['StopFailure', 'failure'], ['PreToolUse', 'guard']]) {
      expect(definition).toMatch(new RegExp(`^  ${event}:\\n(?:    .*\\n)*?.*hook\\.mjs" ${argument}$`, 'm'))
    }
  })
})
