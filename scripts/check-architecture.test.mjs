import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'
// 읽는 데 가장 오래 걸린다. 첫 시험의 제한 시간에 들지 않게 미리 읽는다.
import 'typescript'

const script = join(import.meta.dirname, 'check-architecture.mjs')
const dependencies = (...names) => JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, '*'])) })
const folders = []
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

let runs = 0
/**
 * 프로세스를 새로 띄우면 검사(5ms)보다 typescript를 읽는 데(400ms) 시간을 다 쓴다.
 * 주소를 바꿔 불러오면 스크립트가 처음부터 다시 실행된다. 인자와 출력을 함께 쓰므로 동시에 부르지 않는다.
 */
async function check(target) {
  const { argv, exitCode } = process
  const lines = []
  const spies = ['log', 'error'].map((name) => vi.spyOn(console, name).mockImplementation((line) => lines.push(line)))
  process.argv = [process.execPath, script, target]
  process.exitCode = undefined
  try {
    await import(`${pathToFileURL(script).href}?run=${(runs += 1)}`)
    return { status: process.exitCode ?? 0, output: lines.map((line) => `${line}\n`).join('') }
  } finally {
    process.argv = argv
    process.exitCode = exitCode
    spies.forEach((spy) => spy.mockRestore())
  }
}

/** CI처럼 명령으로 실행한다. */
const command = (target) =>
  new Promise((done) => {
    execFile(process.execPath, [script, target], (error, stdout, stderr) =>
      done({ status: error ? error.code : 0, output: stdout + stderr }))
  })

function project() {
  const root = mkdtempSync(join(tmpdir(), 'architecture-'))
  folders.push(root)
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const run = (target = root) => check(target)
  write('packages/core/src/index.ts', 'export const ok = 1\n')
  return { root, write, run }
}

describe('check-architecture', () => {
  // 프로세스 하나에 CPU 0.5초를 쓴다. 코어마다 일이 17개씩 밀린 기계에서는 9초가 걸린다.
  it('명령으로 실행해도 종료 코드와 출력이 같다', { timeout: 60_000 }, async () => {
    const good = project()
    const bad = project()
    bad.write('packages/core/src/bad.ts', 'export const a = Date.now()')
    const [passed, failed] = await Promise.all([command(good.root), command(bad.root)])
    expect(passed.status).toBe(0)
    expect(passed).toEqual(await good.run())
    expect(failed.status).toBe(1)
    expect(failed).toEqual(await bad.run())
  })

  it('허용된 가져오기와 사용은 통과한다 (functions, apps/android 없음)', async () => {
      const { write, run } = project()
    write('packages/core/src/a.ts', [
      "import { ok } from './index.ts'",
      'export const at = (ms: number): Date => new Date(ms)',
      'export const max = Math.max(ok, Date.parse("2026-01-01"))',
      'export const own = (history: number[], input: { fetch: number }) => history.length + input.fetch',
      "export const text = 'Date.now() fetch() Math.random()' // new Date()",
    ].join('\n'))
    write('packages/vision/src/a.ts', "import type { ok } from '@scoreboard/core'\nexport type A = typeof ok\n")
    write('apps/web/package.json', dependencies('react', '@scoreboard/vision'))
    write('apps/web/src/a.tsx', [
      "import { useState } from 'react'",
      "import '@scoreboard/vision'",
      "export const load = (lang: string) => import(`./i18n/${lang}.ts`)",
      'export const A = () => <p>{useState(document.title)[0]}</p>',
    ].join('\n'))
    expect(await run()).toMatchObject({ status: 0 })
  })

  it.each([
    ['정적 import', "import { useState } from 'react'\nexport const a = useState"],
    ['export from', "export * from 'react'"],
    ['동적 import', "export const a = () => import('react')"],
    ['부수효과 import', "import 'react'"],
    ['import 타입', "export type A = import('react').ReactNode"],
    ['require', "export const a = require('react')"],
    ['계산된 경로', 'export const a = (name: string) => import(name)'],
    ['내장 모듈', "import 'node:fs'"],
    ['상대 경로로 다른 패키지', "import '../../vision/src/index.ts'"],
    ['테스트 파일', "import './a.test.ts'"],
    ['JSX', 'export const a = <p />', 'tsx'],
    ['Date.now', 'export const a = Date.now()'],
    ['new Date()', 'export const a = new Date()'],
    ['Date()', 'export const a = Date()'],
    ['Date 별칭', 'const D = Date\nexport const a = D.now()'],
    ['Math.random', 'export const a = Math.random()'],
    ['Math 구조 분해', 'const { random } = Math\nexport const a = random()'],
    ["Math['random']", "export const a = Math['random']()"],
    ['performance.now', 'export const a = performance.now()'],
    ['fetch', "export const a = () => fetch('/x')"],
    ['crypto.randomUUID', 'export const a = crypto.randomUUID()'],
    ['globalThis', 'export const a = globalThis.fetch'],
    ['DOM', 'export const a = () => document.title'],
    ['DOM 타입', 'export type A = HTMLCanvasElement'],
    ['reference 지시문', '/// <reference lib="dom" />\nexport const a = 1'],
    ['같은 파일에 declare로 적은 전역', "declare const fetch: (url: string) => unknown\nexport const a = () => fetch('/x')"],
    ['declare global에 적은 전역', 'declare global { var performance: { now(): number } }\nexport const a = () => performance.now()'],
    ['현재 시각을 적는 Intl', "export const a = () => new Intl.DateTimeFormat('ko').format()"],
  ])('core 위반: %s', async (_, source, extension = 'ts') => {
      const { write, run } = project()
    write(`packages/core/src/bad.${extension}`, source)
    const { status, output } = await run()
    expect(status).toBe(1)
    expect(output).toContain(`packages/core/src/bad.${extension}:`)
  })

  it.each([
    ['packages/vision/src/bad.ts', "import 'react'"],
    ['packages/vision/src/bad.ts', 'export const a = () => document.title'],
    ['packages/vision/src/bad.ts', "export const a = () => fetch('/x')"],
    ['packages/vision/src/bad.ts', "import '../../../apps/web/src/a.ts'"],
    ['apps/web/src/bad.ts', "import 'wrangler'"],
    ['apps/web/src/bad.ts', "import '../../../functions/api/v1/health.ts'"],
    ['apps/web/src/bad.ts', 'export type A = D1Database'],
    ['apps/android/src/bad.ts', "import '@scoreboard/core'"],
    ['functions/bad.ts', "import '@scoreboard/vision'"],
    ['functions/bad.ts', "import 'react'"],
    ['functions/bad.ts', "import '../workers/maintenance/index.ts'"],
    ['workers/bad.ts', "import '@scoreboard/core'"],
    ['workers/bad.ts', "import '../functions/api/v1/_lib/db.ts'"],
    ['functions/bad.ts', "import '../packages/vision/src/index.ts'"],
  ])('%s 위반: %s', async (path, source) => {
      const { write, run } = project()
    // 의존성에 적어도 쓸 수 없는 것들이다.
    write('apps/web/package.json', dependencies('wrangler'))
    write('package.json', dependencies('react', '@scoreboard/vision'))
    write(path, source)
    const { status, output } = await run()
    expect(status).toBe(1)
    expect(output).toContain(`${path}:1`)
  })

  it('배포되는 코드는 개발할 때만 쓰는 패키지를 가져올 수 없다', async () => {
    const { write, run } = project()
    write('package.json', JSON.stringify({ devDependencies: { 'axe-core': '*' } }))
    write('apps/web/package.json', JSON.stringify({ devDependencies: { 'axe-core': '*' } }))
    write('apps/web/src/a.ts', "import 'axe-core'")
    write('functions/a.ts', "import 'axe-core'")
    const { status, output } = await run()
    expect(status).toBe(1)
    expect(output).toContain('apps/web/src/a.ts:1')
    expect(output).toContain('functions/a.ts:1')
  })

  it('안드로이드의 빌드 결과와 복사한 웹은 검사하지 않는다', async () => {
    const { write, run } = project()
    for (const path of ['app/build/a.js', 'build/a.js', '.gradle/a.js', 'app/src/main/assets/public/a.js']) write(`apps/android/${path}`, "import '@scoreboard/core'")
    expect(await run()).toMatchObject({ status: 0 })
  })

  it('빌드 결과와 이름이 같은 소스 폴더는 검사한다', async () => {
    const { write, run } = project()
    write('packages/core/src/build/a.ts', 'export const a = Date.now()')
    write('apps/web/src/assets/a.ts', 'export type A = D1Database')
    const { status, output } = await run()
    expect(status).toBe(1)
    expect(output).toContain('packages/core/src/build/a.ts:1')
    expect(output).toContain('apps/web/src/assets/a.ts:1')
  })

  it('functions는 core와 의존성에 적은 외부 패키지를 쓸 수 있다', async () => {
      const { write, run } = project()
    write('package.json', dependencies('some-library'))
    write('functions/a.ts', "import '@scoreboard/core'\nimport 'some-library'\nexport const a = Date.now()\n")
    expect(await run()).toMatchObject({ status: 0 })
  })

  it('테스트 파일은 검사하지 않는다', async () => {
      const { write, run } = project()
    write('packages/core/src/a.test.ts', "import 'vitest'\nexport const a = Math.random()\n")
    write('apps/web/src/testing/setup.ts', "import 'vitest'\n")
    expect(await run()).toMatchObject({ status: 0 })
  })

  it('배포되는 코드는 시험 준비 파일을 가져올 수 없다', async () => {
      const { write, run } = project()
    write('apps/web/src/testing/setup.ts', "import 'vitest'\n")
    write('apps/web/src/testing/fake.ts', "import './setup.ts'\n")
    const { status, output } = await run()
    expect(status).toBe(1)
    expect(output).toContain('apps/web/src/testing/fake.ts:1')
  })

  it('core의 package.json에 의존성을 넣으면 실패한다', async () => {
      const { write, run } = project()
    write('packages/core/package.json', JSON.stringify({ dependencies: { react: '1' } }))
    expect((await run()).status).toBe(1)
  })

  it('대상 폴더가 틀리면 실패한다', async () => {
      const { root, run } = project()
    expect((await run(join(root, 'nothing'))).status).toBe(1)
  })
})
