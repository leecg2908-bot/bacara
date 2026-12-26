import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openBoard } from './board.mjs'
import { next, statusText, submit } from './cli.mjs'
import { guard, onFailure, onStop } from './hook.mjs'
import { waitForWork, wakeAll } from './signal.mjs'

const task = (id, change = {}) => ({ id, title: `${id} 제목`, brief: `${id} 할 일`, scope: [`src/${id}/`], after: [], verify: ['true'], ...change })
const done = (board, id) => board.finish(id, { status: 'done', summary: `${id} 요약` })

let root, board
const start = (...tasks) => board.create({ goal: '시험', frozen: ['src/T1/taken.ts'] }, tasks)
const stop = (agent, wait = 5_000) => onStop(board, agent, root, wait)
/** 훅이 기다리기 시작했음을 작업판의 기록으로 확인한다. */
const idle = (count = 1) => expect.poll(() => board.events().filter((event) => event.type === 'idle').length).toBe(count)

/** 하네스 모듈을 쓰는 다른 프로세스를 띄운다. `{board}`와 `{signal}`은 모듈의 주소로 바뀐다. */
function program(code, env) {
  const source = code.replace(/\{(board|signal)\}/g, (_, name) => new URL(`./${name}.mjs`, import.meta.url).href)
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env: { ...process.env, ...env } })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
  return { child, closed: new Promise((resolve) => child.on('close', () => resolve(output))) }
}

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
    expect(board.events().at(-1)).toMatchObject({ type: 'left' })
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

  it('살펴보는 사이에 선행 작업이 끝나도 남은 작업이 없다고 하지 않는다', async () => {
    start(task('T1'), task('T2', { after: ['T1'], notBy: ['T1'] }))
    await stop('a')
    const { result } = board
    let reads = 0
    board.result = (id) => {
      const value = result(id)
      if (id === 'T1' && (reads += 1) === 2) {
        done(board, 'T1')
        void wakeAll(board.dir)
      }
      return value
    }
    expect((await stop('b')).reason).toContain('작업 T2')
  })

  it('리더가 작업을 더하는 중이라 선행 작업이 아직 없으면 기다린다', async () => {
    start(task('T1'))
    await stop('a')
    board.addTasks([task('T2', { after: ['T3'] })])
    expect((await stop('b', 50)).reason).toContain('아직 줄 작업이 없습니다')
    expect(board.events().at(-1)).toMatchObject({ type: 'waiting', worker: 'W2' })
  })

  it('막혔다가 되돌아온 작업을 다시 맡으면 재촉도 처음부터 한다', async () => {
    start(task('T1'))
    for (let count = 0; count < 5; count += 1) await stop('a')
    expect(board.result('T1')).toMatchObject({ status: 'blocked' })
    board.requeue('T1', '다시')
    await stop('a')
    expect((await stop('a')).reason).toContain('아직 제출하지')
  })

  it('오래 기다리면 멈춘 워커로 보이기 전에 한 번 깨웠다가 다시 재운다', async () => {
    start(task('T1'), task('T2', { after: ['T1'] }))
    await stop('a')
    const answer = await stop('b', 50)
    expect(answer).toMatchObject({ decision: 'block', reason: expect.stringContaining('아직 줄 작업이 없습니다') })
    expect(board.events().at(-1)).toMatchObject({ type: 'waiting', worker: 'W2' })
    // 깨어 있는 사이에 열린 작업도 다시 멈추면 바로 받는다.
    done(board, 'T1')
    expect((await stop('b')).reason).toContain('작업 T2')
  })

  it('훅이 재우는 시간은 Claude Code가 멈춘 에이전트를 끝내는 600초보다 짧다', () => {
    const [, minutes] = /const WAIT_MS = (\d+) \* 60_000/.exec(readFileSync(join(import.meta.dirname, 'hook.mjs'), 'utf8'))
    expect(Number(minutes) * 60).toBeLessThan(570)
  })

  it('자기가 고친 것을 스스로 교차 검토하지 않는다', async () => {
    start(task('T1'), task('T2', { after: ['T1'], notBy: ['T1'], scope: [], verify: [] }))
    await stop('a')
    done(board, 'T1')
    expect(await stop('a')).toBeUndefined()
    expect((await stop('b')).reason).toContain('작업 T2')
  })
})

describe('프로세스 여럿이 함께 쓸 때', () => {
  it('한 에이전트의 이름은 하나고, 한 작업은 한 번만 나가며, 쓰는 중인 파일을 읽지 않는다', async () => {
    const ids = Array.from({ length: 80 }, (_, index) => `T${index + 1}`)
    start(...ids.map((id) => task(id)))
    const code = `import { openBoard } from '{board}'
      const board = openBoard(${JSON.stringify(board.dir)})
      const names = [], taken = []
      while (Date.now() < ${Date.now() + 1500});
      for (let index = 0; index < 40; index += 1) names.push(board.worker('agent-' + index))
      for (let task; (task = board.take('W1')); ) taken.push(task.id)
      console.log(JSON.stringify({ names, taken }))`
    const outputs = await Promise.all(Array.from({ length: 4 }, () => program(code).closed))
    const answers = outputs.map((output) => JSON.parse(output))
    for (const { names } of answers) expect(names).toEqual(answers[0].names)
    expect(readdirSync(join(board.dir, 'workers'))).toHaveLength(40)
    expect(answers.flatMap(({ taken }) => taken).sort()).toEqual([...ids].sort())
  })

  it('같은 워커의 훅이 둘 떠 있어도 모두 깨운다', async () => {
    let isOpen = false
    const check = () => (isOpen ? '일' : undefined)
    const waiting = [waitForWork(root, 'W1', check, 2_000), waitForWork(root, 'W1', check, 2_000)]
    await expect.poll(() => readdirSync(join(root, 'waiting')).length).toBe(2)
    isOpen = true
    expect(await wakeAll(root)).toBe(2)
    expect(await Promise.all(waiting)).toEqual(['일', '일'])
  })

  const WAIT = `import { waitForWork } from '{signal}'
    let calls = 0
    console.log(await waitForWork(process.env.BOARD, 'W1', () => ((calls += 1) > 1 ? '깼다' : undefined), 5000))`
  const asleep = () => expect.poll(() => readdirSync(root), { timeout: 5_000 }).toContain('waiting').then(() => expect.poll(() => readdirSync(join(root, 'waiting')).length).toBe(1))

  it('임시 폴더(TMPDIR)가 다른 프로세스가 재운 훅도 깨운다', async () => {
    const { closed } = program(WAIT, { BOARD: root, TMPDIR: realpathSync('/tmp') })
    await asleep()
    expect(await wakeAll(root)).toBe(1)
    expect((await closed).trim()).toBe('깼다')
  })

  it('강제로 끝난 훅이 남긴 소켓은 깨운 수에 넣지 않고 지운다', async () => {
    const { child, closed } = program(WAIT, { BOARD: root })
    await asleep()
    child.kill('SIGKILL')
    await closed
    expect(await wakeAll(root)).toBe(0)
    expect(readdirSync(join(root, 'waiting'))).toEqual([])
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

  it('제출하는 명령에 이름을 넣어 알려 준다', async () => {
    start(task('T1'))
    expect(await next(board, root, 'agy')).toMatch(/submit T1 --as 'agy' [\s\S]*block T1 --as 'agy' /)
    await expect(next(board, root, 'agy')).rejects.toThrow("submit T1 --as 'agy'")
  })

  it('훅이 있는 워커에게는 이름을 요구하지 않는다', async () => {
    start(task('T1'))
    expect((await stop('a')).reason).not.toContain('--as')
    expect(() => board.checkCaller('T1')).not.toThrow()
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

  it.each([
    'git status --short',
    'git diff HEAD~1 -- src',
    'git log --grep "commit"',
    'git merge-base main HEAD',
    'git --no-pager show merge.ts',
    'git stash list',
    'git diff -- vitest.config.ts scripts/deploy-pages.mjs apps/android/gradlew',
    'npx vitest run a.test.ts --maxWorkers=1',
    'npx vitest run exactOdds -t "큰 수" --maxWorkers=1 2>&1 | tail -5',
    'npx vitest run --testTimeout 60000 --maxWorkers=1 a.test.ts >/tmp/pad/out.txt 2>&1; tail -5 /tmp/pad/out.txt',
    'npx eslint scripts/deploy-pages.mjs',
    `grep -rn 'git push' README.md`,
    'cd /tmp/pad && node a.mjs',
    `cat > /tmp/pad/a.sh <<'EOF'\nnpm test\nEOF`,
    'node scripts/harness/cli.mjs submit T1 --summary "끝"',
    'node scripts/harness/cli.mjs submit T1 --summary "npm test 대신 vitest로 확인. git commit은 하지 않음"',
    `node scripts/harness/cli.mjs submit T1 --summary "$(cat <<'EOF'\ngit push는 하지 않음\nEOF\n)"`,
    'npx tsc -b',
  ])(
    '읽거나 자기 일을 하는 명령은 둔다: %s',
    (command) => expect(why(bash(command))).toBeUndefined(),
  )

  it.each([
    ['git commit -am x', 'git 상태'],
    [`git -C /repo push origin main`, 'git 상태'],
    ['git stash', 'git 상태'],
    ['git -c user.name=x commit -m y', 'git 상태'],
    ['git rm a.ts', 'git 상태'],
    ['git apply a.patch', 'git 상태'],
    ['git branch -D x', 'git 상태'],
    ['bash -c "git commit -am x"', 'git 상태'],
    ['echo "$(git push)"', 'git 상태'],
    ['bash <<EOF\ngit push\nEOF', 'git 상태'],
    ['npm ci', '의존성'],
    ['npm --prefix apps/web add x', '의존성'],
    ['npm test', '전체 검사'],
    ['npm run check', '전체 검사'],
    ['npm run check; echo $?', '전체 검사'],
    ['npm -w apps/web run build|tail', '전체 검사'],
    ['cd apps/android && ./gradlew test', '전체 검사'],
    ['npx vitest run --maxWorkers=1', '전체 검사'],
    ['npx vitest run --maxWorkers=1 > /tmp/pad/out.txt 2>&1', '전체 검사'],
    ['npx vitest run --testTimeout 60000 --bail 1 --maxWorkers=1', '전체 검사'],
    ['npx vitest run a.test.ts', 'maxWorkers'],
    ['pkill -f vitest', 'PID'],
    ['node scripts/deploy-pages.mjs preview', '배포'],
    ['cd ../.. && ls', '옮겨 가지'],
    ['cd ~/other && ls', '옮겨 가지'],
    ['npx wrangler d1 execute DB --remote', '배포'],
    ['gh pr create', '배포'],
    ['node scripts/harness/cli.mjs submit T2 --summary x', '맡은 작업은 T1'],
    ['node scripts/harness/cli.mjs requeue T2', '리더나'],
    ['node scripts/harness/cli.mjs next W9', '리더나'],
  ])('다른 워커나 저장소 밖에 영향을 주는 명령은 막는다: %s', (command, reason) => expect(why(bash(command))).toContain(reason))

  it('무거운 검사는 허락한 작업에서만 돌린다', () => expect(bash('npm run android:check', 'W2')).toBeUndefined())

  it('다른 체크아웃에서 명령을 돌리지 못한다', () => {
    for (const command of ['ls', `cd ${root}-other && ls`, `cd ${root}/../../../other && ls`]) {
      expect(why(guard(board, 'W1', root, { tool_name: 'Bash', tool_input: { command } }))).toContain('다른 체크아웃')
    }
  })

  it('이미 이 체크아웃 안이면 cd 앞머리가 없어도 되지만, 막는 규칙은 그대로다', () => {
    const here = (command, cwd = root) => guard(board, 'W1', root, { tool_name: 'Bash', tool_input: { command }, cwd })
    expect(here('ls src')).toBeUndefined()
    expect(here('cd src && ls')).toBeUndefined()
    expect(here('cd .. && ls', join(root, 'src'))).toBeUndefined()
    expect(why(here('cd ../../../other && ls'))).toContain('다른 체크아웃')
    expect(why(here('ls', `${root}-other`))).toContain('다른 체크아웃')
    expect(why(here('git commit -m x'))).toContain('git 상태')
    expect(why(here('npm test'))).toContain('전체 검사')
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

  it('검증하는 사이에 되돌려져 다른 워커가 맡았으면 커밋하지도, 그 워커의 일을 끝내지도 않는다', async () => {
    const steal = `import { openBoard } from '${new URL('./board.mjs', import.meta.url).href}'; const board = openBoard('.harness'); board.requeue('T3', '느림'); board.take('W9')`
    board.addTasks([task('T3', { verify: [`'${process.execPath}' --input-type=module -e "${steal}"`] })])
    await stop('c')
    write('src/T3/a.txt', '늦은 일')
    await expect(submit(board, root, 'T3', { message: 'fix: late', summary: '늦음' })).rejects.toThrow('되돌려졌거나')
    expect(board.result('T3')).toBeUndefined()
    expect(board.claim('T3')).toMatchObject({ worker: 'W9' })
    expect(git('log', '--oneline').trim().split('\n')).toHaveLength(1)
  })

  it.each([
    ['훅이 없는 다른 워커', () => next(board, root, 'codex')],
    ['훅으로 도는 워커', () => stop('c')],
  ])('되돌려진 줄 모르는 예전 워커는 %s가 맡은 작업을 끝내지 못한다', async (_, takeOver) => {
    board.addTasks([task('T3')])
    await next(board, root, 'agy')
    board.requeue('T3', '느림')
    await takeOver()
    const claim = board.claim('T3')
    write('src/T3/a.txt', '늦은 일')
    await expect(submit(board, root, 'T3', { message: 'fix: late', summary: '늦음', as: 'agy' })).rejects.toThrow('agy가 지금 맡은 작업이 아닙니다')
    expect(() => board.checkCaller('T3', 'agy')).toThrow('next를 부르세요')
    expect(board.result('T3')).toBeUndefined()
    expect(board.claim('T3')).toEqual(claim)
    expect(git('log', '--oneline').trim().split('\n')).toHaveLength(1)
  })

  it('훅이 없는 워커는 이름을 밝혀야 제출할 수 있다', async () => {
    board.addTasks([task('T3')])
    await next(board, root, 'agy')
    write('src/T3/a.txt', '일')
    await expect(submit(board, root, 'T3', { message: 'fix: c', summary: '고침' })).rejects.toThrow('--as')
    expect((await submit(board, root, 'T3', { message: 'fix: c', summary: '고침', as: 'agy' })).files).toEqual(['src/T3/a.txt'])
  })

  it('되돌려진 배정으로는 작업을 끝낼 수 없다', () => {
    const old = board.claim('T1')
    board.requeue('T1', '느림')
    board.take('W9')
    expect(() => board.finish('T1', { status: 'done', summary: '늦음' }, old)).toThrow('되돌려져')
    expect(board.result('T1')).toBeUndefined()
  })

  it('파일 이름의 대괄호를 무늬로 읽어 다른 워커의 파일까지 커밋하지 않는다', async () => {
    board.addTasks([task('T3', { scope: ['api/[id].txt'] })])
    await stop('c')
    write('api/[id].txt', '내 것')
    write('api/d.txt', '남의 것')
    const { files } = await submit(board, root, 'T3', { message: 'fix: id', summary: '고침' })
    expect(files).toEqual(['api/[id].txt'])
    expect(git('status', '--porcelain', '-uall').trim()).toBe('?? api/d.txt')
  })

  it('색인에만 남은 파일 때문에 제출이 막히지 않는다', async () => {
    write('src/T2/gone.txt', '지울 것')
    git('add', 'src/T2/gone.txt')
    rmSync(join(root, 'src/T2/gone.txt'))
    expect(await submit(board, root, 'T2', { message: 'fix: gone', summary: '고칠 것 없음' })).toEqual({ commit: undefined, files: [] })
    expect(board.result('T2')).toMatchObject({ status: 'done' })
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

  it('세션을 연 폴더의 훅이 돌아도, 워커가 일하는 워크트리의 작업판을 쓴다', async () => {
    const git = (...args) => execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=test', ...args], { cwd: root })
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'init')
    git('worktree', 'add', '-q', 'trees/one')
    git('worktree', 'add', '-q', 'trees/two')
    const tree = join(root, 'trees/one')
    mkdirSync(join(tree, 'src/T1'), { recursive: true })
    start(task('T9'))
    openBoard(join(tree, '.harness')).create({ goal: '시험' }, [task('T1')])

    const { answer } = await run('stop', { agent_id: 'a', cwd: join(tree, 'src/T1') })
    expect(answer.reason).toContain('작업 T1')
    expect(answer.reason).toContain(`cd ${tree} && `)
    const edit = (path) => run('guard', { agent_id: 'a', cwd: tree, tool_name: 'Write', tool_input: { file_path: path } })
    expect(await edit(join(tree, 'src/T1/a.ts'))).toEqual({ code: 0, answer: '' })
    expect((await edit(join(root, 'src/T1/a.ts'))).answer).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    // 작업판이 없는 워크트리의 에이전트를 다른 작업판으로 끌어오지 않는다.
    expect(await run('stop', { agent_id: 'b', cwd: join(root, 'trees/two') })).toEqual({ code: 0, answer: '' })
  })

  it('훅이 없는 워커가 명령으로 작업을 막을 때도 이름을 본다', async () => {
    start(task('T1'))
    const cli = (...args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [join(root, 'scripts/harness/cli.mjs'), ...args])
        let output = ''
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
        child.on('close', (code) => resolve({ code, output }))
      })
    expect((await cli('next', 'agy')).output).toContain("block T1 --as 'agy'")
    for (const args of [[], ['--as', 'codex']]) {
      const { code, output } = await cli('block', 'T1', ...args, '--reason', '못 함')
      expect(code).toBe(1)
      expect(output).toContain(args.length > 0 ? 'codex가 지금 맡은 작업이 아닙니다' : '--as')
      expect(board.result('T1')).toBeUndefined()
    }
    expect((await cli('block', 'T1', '--as', 'agy', '--reason', '못 함')).code).toBe(0)
    expect(board.result('T1')).toMatchObject({ status: 'blocked', summary: '못 함' })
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
