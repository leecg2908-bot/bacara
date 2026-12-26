import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deploy } from './deploy-pages.mjs'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const state = {
  branch: 'feature',
  dirty: false,
  strayFiles: [],
  dirtyMigrations: [],
  config: { name: 'site', pages_build_output_dir: './dist', env: { preview: { d1_databases: [{ binding: 'DB', database_name: 'preview', database_id: id }] } } },
  accountId: 'a'.repeat(32),
  features: { prediction: false },
}
const answers = {
  'd1 list': JSON.stringify([{ name: 'preview', uuid: id }]),
  'pages project': JSON.stringify([{ 'Project Name': 'site' }]),
  'pages secret': 'The "preview" environment\n  - AUTH_SECRET: Value Encrypted',
}

describe('배포용 빌드의 환경 변수', { timeout: 60_000 }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'deploy-build-'))
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })

  it('셸과 .env.local에 남은 값이 자동 인식이나 확률 실험을 켜지 못한다', async () => {
    writeFileSync(join(folder, '.env.local'), 'VITE_ENABLE_CAPTURE=true\nVITE_ENABLE_PREDICTION=true\n')
    // npm 대신 Vite가 빌드에 넣을 값을 적는다.
    const log = join(folder, 'log')
    const npm = join(folder, 'npm')
    writeFileSync(npm, `#!${process.execPath}
import(${JSON.stringify(import.meta.resolve('vite'))}).then(({ loadEnv }) =>
  require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv.at(-1), loadEnv('production', ${JSON.stringify(folder)})]) + '\\n'))
`)
    chmodSync(npm, 0o755)
    vi.stubEnv('PATH', `${folder}${delimiter}${process.env.PATH}`)
    vi.stubEnv('VITE_ENABLE_CAPTURE', 'true')
    vi.stubEnv('VITE_ENABLE_PREDICTION', 'true')

    const wrangler = (args) => {
      const answer = answers[args.slice(0, 2).join(' ')]
      if (!answer) throw new Error('빌드 뒤에 멈춤')
      return answer
    }
    await expect(deploy('preview', { state, wrangler, log: () => {} })).rejects.toThrow('빌드 뒤에 멈춤')

    const builds = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    expect(builds.map(([script]) => script)).toEqual(['check', 'build'])
    for (const [, env] of builds) expect(Object.values(env)).not.toContain('true')
  })
})
