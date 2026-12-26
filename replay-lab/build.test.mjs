// 묶은 HTML 한 파일이 인터넷 없이 열리고, 바깥으로 보내지 않으며, 만든 컴퓨터의 값이 들어가지 않는지 본다.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { JSDOM } from 'jsdom'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { eachFrame } from '../scripts/lib/videoFrames.ts'
import { buildPage } from './build.mjs'
import { calibration, findArea, readEvolution } from './engine.mjs'
import { writeDemo } from './examples.mjs'

const root = join(import.meta.dirname, '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const folder = mkdtempSync(join(tmpdir(), 'replay-build-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let html = ''
let page
beforeAll(async () => {
  html = await buildPage()
  page = new JSDOM(html).window.document
}, 60_000)
const styleOf = () => page.querySelector('style').textContent
const scriptOf = () => page.querySelector('script').textContent

describe('인터넷 없이 열기', () => {
  it('스크립트와 스타일이 하나씩 온전히 들어 있고, 바깥 파일을 부르지 않는다', () => {
    expect(html).not.toMatch(/\/\*(STYLE|APP)\*\//)
    expect(page.scripts).toHaveLength(1)
    expect(page.querySelectorAll('style')).toHaveLength(1)
    // 스크립트가 중간에 끊기면 나머지가 글로 보인다.
    expect(page.body.lastElementChild).toBe(page.scripts[0])
    expect(() => new Function(scriptOf())).not.toThrow()
    expect(page.querySelectorAll('[src], link, base, iframe, object, embed')).toHaveLength(0)
    // 주소로 옮겨 가는 것은 사용자가 누르는 출처 링크뿐이다.
    expect([...page.querySelectorAll('[href]')].map((link) => [link.localName, link.rel])).toEqual([['a', 'noreferrer']])
    expect(styleOf()).not.toContain('@import')
    expect([...styleOf().matchAll(/url\(([^:)]*:)/g)].map(([, scheme]) => scheme)).toEqual(['data:'])
  })

  it('보안 정책이 스타일과 스크립트보다 먼저 나와 모든 연결을 막는다', () => {
    const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]')
    expect(policy.compareDocumentPosition(page.querySelector('style')) & 4).toBe(4)
    const rules = Object.fromEntries(policy.content.split(';').map((rule) => rule.trim().split(/ (.*)/, 2)))
    expect(rules).toMatchObject({ 'default-src': "'none'", 'connect-src': "'none'" })
    expect(policy.content).not.toMatch(/https?:|\*/)
  })

  it('바깥으로 요청할 수 있는 코드가 없다', () => {
    const requests = /\b(fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|RTCPeerConnection|sendBeacon|importScripts|SharedWorker|Worker|serviceWorker)\b|\bimport\s*\(/g
    expect(scriptOf().match(requests)).toBeNull()
  })
})

describe('만든 컴퓨터의 값', () => {
  // 셸의 값이 남아 있으면 .env의 값보다 먼저 쓰여 .env를 읽었는지 알 수 없다.
  afterEach(() => vi.unstubAllEnvs())

  it('다시 만들어도, 셸에 VITE_ 값이 있어도 같은 파일이다', async () => {
    vi.stubEnv('VITE_REPLAY_PROBE', 'shell-secret')
    expect(await buildPage()).toBe(html)
    expect(html).not.toContain(root)
  }, 60_000)

  it('.env 파일을 읽지 않는다', () => {
    const lab = join(folder, 'replay-lab')
    cpSync(import.meta.dirname, lab, { recursive: true, filter: (path) => basename(path) !== 'dist' })
    for (const name of ['fixtures', 'LICENSES', 'node_modules', 'packages']) symlinkSync(join(root, name), join(folder, name), 'dir')
    for (const path of [folder, lab]) writeFileSync(join(path, '.env'), 'VITE_REPLAY_PROBE=file-secret\n')
    // 지금 코드는 환경 값을 쓰지 않으므로, 쓰는 코드를 넣어야 읽었는지 드러난다.
    appendFileSync(join(lab, 'app.js'), '\nglobalThis.probe = import.meta.env\n')
    mkdirSync(join(lab, 'dist'))
    execFileSync(process.execPath, [join(lab, 'build.mjs')], { stdio: 'pipe' })
    const built = readFileSync(join(lab, 'dist/Bacara.html'), 'utf8')
    expect(built).toContain('globalThis.probe')
    expect(built).not.toContain('file-secret')
  }, 60_000)
})

describe('글꼴과 라이선스', () => {
  /**
   * 글꼴에 없어 이 컴퓨터의 다른 글꼴로 보이는 글자. 글꼴을 다시 만들면 비운다.
   * 새 글자 때문에 시험이 실패하면 글꼴에 있는 글자로 바꿔 쓰고, 그럴 수 없으면 여기에 더한다.
   */
  const MISSING = '감됐밀알'

  it('화면에 나오는 한글이 글꼴에 있다', () => {
    const font = Buffer.from(/base64,([^)]+)\)/.exec(read('replay-lab/font.css'))[1], 'base64')
    const has = glyphsOf(font)
    expect(has('가') && !has('힣')).toBe(true)
    const shown = new Set((page.body.textContent + page.title).match(/[가-힣]/g))
    expect([...shown].filter((letter) => !has(letter) && !MISSING.includes(letter)).join('')).toBe('')
  })

  it('글꼴과 가져온 코드의 저작권 표시와 라이선스 글이 결과물에 남는다', () => {
    expect(styleOf()).toContain("Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'")
    expect(styleOf()).toContain(read('LICENSES/noto-sans-kr.txt'))
    expect(scriptOf()).toContain(read('LICENSES/nine-road-baccarat-lab.txt'))
  })
})

const noFfmpeg = spawnSync('ffmpeg', ['-version']).status !== 0

describe.skipIf(noFfmpeg)(`${noFfmpeg ? '(ffmpeg이 없어 건너뜀) ' : ''}연습용 영상`, () => {
  it('다시 읽으면 41~44판이 2초씩 차례로 나온다', async () => {
    const video = join(folder, 'demo.webm')
    writeDemo(video)
    const all = calibration.map((round) => round.outcome).join('')
    const seen = []
    await eachFrame(video, { crop: { x: 0, y: 0, width: 640, height: 360 }, start: 0, seconds: 8, fps: 5 }, (frame) => seen.push(readEvolution(frame, findArea(frame), [])))
    expect(seen).toEqual([41, 42, 43, 44].flatMap((count) => new Array(10).fill(all.slice(0, count))))
  }, 60_000)
})

/** TrueType 글꼴의 글자표(cmap 4형식)를 읽어, 그림이 있는 글자인지 알려 준다. */
function glyphsOf(font) {
  const tables = Array.from({ length: font.readUInt16BE(4) }, (_, index) => 12 + index * 16)
  const cmap = font.readUInt32BE(tables.find((at) => font.toString('latin1', at, at + 4) === 'cmap') + 8)
  const at = cmap + font.readUInt32BE(cmap + 8)
  if (font.readUInt16BE(at) !== 4) throw new Error('글자표가 4형식이 아닙니다.')
  const count = font.readUInt16BE(at + 6) / 2
  const [ends, starts, deltas, offsets] = [14, 16 + count * 2, 16 + count * 4, 16 + count * 6].map((from) => at + from)
  return (letter) => {
    const code = letter.codePointAt(0)
    const index = Array.from({ length: count }, (_, one) => one).find((one) => font.readUInt16BE(ends + one * 2) >= code)
    const start = font.readUInt16BE(starts + index * 2)
    if (code < start) return false
    const offsetAt = offsets + index * 2
    const offset = font.readUInt16BE(offsetAt)
    const glyph = offset === 0 ? code : font.readUInt16BE(offsetAt + offset + (code - start) * 2)
    return glyph !== 0 && ((glyph + font.readUInt16BE(deltas + index * 2)) & 0xffff) !== 0
  }
}
