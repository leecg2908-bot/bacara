import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { copyAssets, pageForApp } from './android-assets.mjs'

const repo = join(import.meta.dirname, '..')
const page = readFileSync(join(repo, 'apps/web/index.html'), 'utf8')
const headers = readFileSync(join(repo, 'apps/web/public/_headers'), 'utf8')

const contentOf = (html, attribute) => html.match(new RegExp(`<meta ${attribute} content="([^"]*)"`))?.[1]

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'android-assets-'))
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('apps/web/dist/index.html', page)
  write('apps/web/dist/_headers', headers)
  write('apps/web/dist/sw.js', 'x')
  write('apps/web/dist/assets/index-1.js', 'x')
  write('apps/web/dist/config/profiles.json', '{}')
  write('apps/android/update.html', '<!doctype html>')
  const assets = join(root, 'apps/android/app/src/main/assets')
  return { root, write, assets, read: (path) => readFileSync(join(assets, path), 'utf8') }
}

describe('앱에 넣는 첫 화면', () => {
  it('웹과 같은 보안 정책을 스크립트보다 먼저 넣는다', () => {
    const html = pageForApp(page, headers)
    const policy = contentOf(html, 'http-equiv="Content-Security-Policy"')
    const original = headers.match(/Content-Security-Policy: (.+)/)[1]
    expect(policy).toContain("script-src 'self'")
    expect(original).toBe(`${policy}; frame-ancestors 'none'`)
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'))
  })

  it('작은 창에서 두 손가락으로 화면이 커지지 않게 한다', () => {
    expect(contentOf(pageForApp(page, headers), 'name="viewport"')).toBe('width=device-width, initial-scale=1.0, minimum-scale=1, maximum-scale=1')
  })

  it('넣을 자리나 정책을 찾지 못하면 만들지 않는다', () => {
    expect(() => pageForApp('<html></html>', headers)).toThrow()
    expect(() => pageForApp(page, '/*\n')).toThrow()
  })
})

describe('웹 빌드 결과를 앱에 넣기', () => {
  it('앱에서 쓰지 않는 것을 빼고 복사한다', () => {
    const { root, assets, read } = makeRepo()
    copyAssets(root)
    expect(read('public/assets/index-1.js')).toBe('x')
    expect(read('public/config/profiles.json')).toBe('{}')
    expect(read('public/index.html')).toContain('Content-Security-Policy')
    for (const name of ['sw.js', '_headers']) expect(existsSync(join(assets, 'public', name)), name).toBe(false)
  })

  it('앞서 넣은 파일을 지우고 새로 넣는다', () => {
    const { root, write, assets } = makeRepo()
    write('apps/android/app/src/main/assets/public/assets/index-0.js', '옛 파일')
    copyAssets(root)
    expect(existsSync(join(assets, 'public/assets/index-0.js'))).toBe(false)
  })

  it('로그를 끄고, 오래된 WebView에는 안내 화면을 보이고, 디버깅은 빌드의 종류에 맡긴다', () => {
    const { root, read } = makeRepo()
    copyAssets(root)
    const config = JSON.parse(read('capacitor.config.json'))
    expect(config.loggingBehavior).toBe('none')
    expect(config.android).toEqual({ minWebViewVersion: 111 })
    expect(read(`public/${config.server.errorPath}`)).toBe('<!doctype html>')
    expect(JSON.parse(read('capacitor.plugins.json'))).toEqual([])
  })

  it('빌드 결과가 없으면 있던 파일을 건드리지 않는다', () => {
    const root = mkdtempSync(join(tmpdir(), 'android-assets-'))
    const old = join(root, 'apps/android/app/src/main/assets/public/index.html')
    mkdirSync(dirname(old), { recursive: true })
    writeFileSync(old, '앞서 넣은 화면')
    expect(() => copyAssets(root)).toThrow('npm run build')
    expect(readFileSync(old, 'utf8')).toBe('앞서 넣은 화면')
  })

  it('확률 실험 코드가 섞인 웹 빌드는 거절한다', () => {
    const { root, write } = makeRepo()
    write('apps/web/dist/assets/index-1.js', 'fetch("/api/v1/decision")')
    expect(() => copyAssets(root)).toThrow('VITE_ENABLE_PREDICTION')
  })
})

describe('오래된 WebView 안내 화면', () => {
  const html = readFileSync(join(repo, 'apps/android/update.html'), 'utf8')

  it('스크립트 없이 세 언어로 안내한다', () => {
    expect(html).not.toMatch(/<script|\son\w+=/i)
    for (const lang of ['ko', 'en', 'zh-Hans']) expect(html).toContain(`<section lang="${lang}">`)
  })
})
