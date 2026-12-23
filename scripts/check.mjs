// 서로 의존하지 않는 검사를 동시에 실행하고, 실패한 것의 출력과 건너뛴 시험의 수만 보여 준다.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const names = ['typecheck', 'lint', 'test', 'build', ...Object.keys(scripts).filter((name) => name.startsWith('check:'))]

const results = await Promise.all(
  names.map(
    (name) =>
      new Promise((done) => {
        const started = Date.now()
        const child = spawn('npm', ['run', '--silent', name], { cwd: root })
        let output = ''
        child.stdout.on('data', (chunk) => (output += chunk))
        child.stderr.on('data', (chunk) => (output += chunk))
        child.on('error', (error) => done({ name, ok: false, output: String(error), seconds: 0 }))
        child.on('close', (code) => {
          const seconds = ((Date.now() - started) / 1000).toFixed(1)
          console.log(`${code === 0 ? '통과' : '실패'}  ${name} (${seconds}초)`)
          // 통과했어도 건너뛴 시험은 알린다. 녹화 영상이 없으면 인식 회귀 시험을 건너뛴다.
          if (code === 0) for (const line of output.split('\n')) if (line.includes(' skipped')) console.log(`      ${line.trim()}`)
          done({ name, ok: code === 0, output, seconds })
        })
      }),
  ),
)

const failed = results.filter((result) => !result.ok)
for (const { name, output } of failed) console.error(`\n===== ${name}\n${output}`)
if (failed.length > 0) process.exitCode = 1
