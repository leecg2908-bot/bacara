import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const script = join(import.meta.dirname, 'check-licenses.mjs')
const folders = []
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

/** 테스트를 동시에 실행하므로 테스트마다 자기 임시 폴더를 쓴다. */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'licenses-'))
  folders.push(root)
  const writeJson = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), JSON.stringify(value))
  }
  const run = (packages) => {
    writeJson('package-lock.json', { lockfileVersion: 3, packages: { '': {}, ...packages } })
    return new Promise((done) => {
      execFile(process.execPath, [script, root], (error, stdout, stderr) =>
        done({ status: error ? error.code : 0, output: stdout + stderr }))
    })
  }
  writeJson('package.json', { workspaces: ['apps/web', 'packages/*'] })
  return { writeJson, run }
}

describe.concurrent('check-licenses', () => {
  it('허용 목록과 작업 공간은 통과한다', async () => {
      const { run } = project()
    const result = await run({
      'apps/web': { name: 'web' },
      'packages/core': { name: 'core' },
      'node_modules/core': { resolved: 'packages/core', link: true },
      'node_modules/a': { license: 'MIT' },
      'node_modules/b': { license: '(GPL-3.0-only OR Apache-2.0)' },
    })
    expect(result).toMatchObject({ status: 0 })
  })

  it.each(['GPL-3.0-only', 'LGPL-3.0-or-later', 'AGPL-3.0-only', 'MPL-2.0', 'MIT AND GPL-2.0-only', 'UNLICENSED', '(MIT', undefined])(
    '배포 의존성의 %s 는 실패한다',
    async (license) => {
      const { run } = project()
      const { status, output } = await run({ 'node_modules/bad': { license } })
      expect(status).toBe(1)
      expect(output).toContain('bad (배포)')
    },
  )

  it.each(['GPL-3.0-only', 'LGPL-3.0-or-later'])('예외에 없는 개발 도구의 %s 는 실패한다', async (license) => {
      const { run } = project()
    expect((await run({ 'node_modules/bad': { license, dev: true } })).status).toBe(1)
  })

  it('이름을 적은 개발 도구는 그 라이선스만 통과한다', async () => {
      const { run } = project()
    const path = 'node_modules/@img/sharp-libvips-linux-x64'
    const passed = await run({ [path]: { license: 'LGPL-3.0-or-later', dev: true, optional: true } })
    expect(passed).toMatchObject({ status: 0 })
    expect(passed.output).toContain('개발 도구 예외 1개')
    expect((await run({ [path]: { license: 'GPL-3.0-only', dev: true } })).status).toBe(1)
  })

  it.each([{}, { optional: true }, { devOptional: true }])('배포에 들어가면 예외가 없다 %o', async (flags) => {
      const { run } = project()
    const path = 'node_modules/@img/sharp-libvips-linux-x64'
    expect((await run({ [path]: { license: 'LGPL-3.0-or-later', ...flags } })).status).toBe(1)
  })

  it('이름을 적은 글꼴은 배포에 들어가도 OFL만 통과한다', async () => {
    const { run } = project()
    const passed = await run({ 'node_modules/pretendard': { license: 'OFL-1.1' } })
    expect(passed).toMatchObject({ status: 0 })
    expect(passed.output).toContain('글꼴 예외 1개')
    expect((await run({ 'node_modules/pretendard': { license: 'GPL-3.0-only' } })).status).toBe(1)
    expect((await run({ 'node_modules/other-font': { license: 'OFL-1.1' } })).status).toBe(1)
  })

  it('중첩된 경로의 설치되지 않은 선택 의존성도 lock 파일로 검사한다', async () => {
      const { run } = project()
    const result = await run({ 'node_modules/a/node_modules/b': { license: 'GPL-3.0-only', optional: true } })
    expect(result.status).toBe(1)
  })

  it('설치된 package.json의 라이선스가 lock과 다르면 둘 다 확인한다', async () => {
      const { writeJson, run } = project()
    writeJson('node_modules/a/package.json', { license: 'GPL-3.0-only' })
    expect((await run({ 'node_modules/a': { license: 'MIT' } })).status).toBe(1)
  })

  it('lock에 값이 없으면 설치된 package.json의 옛 형식도 읽는다', async () => {
      const { writeJson, run } = project()
    writeJson('node_modules/a/package.json', { licenses: [{ type: 'MIT' }] })
    expect(await run({ 'node_modules/a': {} })).toMatchObject({ status: 0 })
  })

  it('작업 공간이 아닌 로컬 폴더 의존성은 검사한다', async () => {
      const { run } = project()
    expect((await run({ 'vendor/x': { license: 'GPL-3.0-only' } })).status).toBe(1)
  })
})
