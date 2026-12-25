import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { serviceWorkerPlugin } from '../serviceWorkerPlugin.ts'

type Files = Record<string, string>
const ORIGIN = 'https://scoreboard.example'
const TYPES: Files = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.woff2': 'font/woff2' }

const folders: string[] = []
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

/** 배포할 때처럼 빌드 결과로 sw.js를 만든다. */
async function buildWorker(files: Files) {
  const dir = mkdtempSync(join(tmpdir(), 'service-worker-'))
  folders.push(dir)
  for (const [path, text] of Object.entries({ _headers: '', ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const { writeBundle } = serviceWorkerPlugin(join(import.meta.dirname, 'sw.ts'))
  await (writeBundle as unknown as (options: { dir: string }) => Promise<void>)({ dir })
  return readFileSync(join(dir, 'sw.js'), 'utf8')
}

/** 서버와 브라우저 한 대. 저장한 것은 버전이 바뀌어도 남는다. */
function openBrowser() {
  type Key = string | { url: string }
  type Worker = (type: string, event?: object) => Promise<unknown>
  const pathOf = (key: Key) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).pathname
  const stores = new Map<string, Map<string, Response>>()
  let site: Files = {}
  let active: Worker

  // Cloudflare Pages는 없는 주소에도 index.html을 200으로 준다.
  const fetch = async (key: Key) => {
    const path = pathOf(key).slice(1)
    const file = path in site ? path : 'index.html'
    return new Response(site[file], { headers: { 'content-type': TYPES[extname(file)]! } })
  }
  const cacheOf = (store: Map<string, Response>) => ({
    match: async (key: Key) => store.get(pathOf(key))?.clone(),
    put: async (key: Key, response: Response) => void store.set(pathOf(key), response),
    // 실제 Cache.keys()처럼 Request 모양으로 돌려준다.
    keys: async () => [...store.keys()].map((path) => ({ url: ORIGIN + path })),
  })
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: Key) => cacheOf([...stores.values()].find((store) => store.has(pathOf(key))) ?? new Map()).match(key),
    open: async (name: string) => cacheOf(stores.get(name) ?? stores.set(name, new Map()).get(name)!),
  }

  return {
    serve: (files: Files) => void (site = files),
    cacheNames: () => [...stores.keys()],
    dropCache: (name: string) => stores.delete(name),
    /** 새 버전을 받아 둔다. served는 그때 서버에 있는 파일이다. */
    async install(release: Files, served = release): Promise<Worker> {
      site = served
      const handlers: Record<string, (event: object) => void> = {}
      const self = {
        location: new URL('/sw.js', ORIGIN),
        clients: { claim: async () => {} },
        addEventListener: (type: string, handler: (event: object) => void) => void (handlers[type] = handler),
      }
      new Function('self', 'caches', 'fetch', await buildWorker(release))(self, caches, fetch)
      const worker: Worker = async (type, event = {}) => {
        let result: unknown
        const keep = (value: unknown) => void (result = value)
        handlers[type]!({ ...event, waitUntil: keep, respondWith: keep })
        return result
      }
      await worker('install')
      return worker
    },
    async activate(worker: Worker) {
      active = worker
      await worker('activate')
    },
    /** 열어 둔 탭이 파일이나 화면을 찾는다. */
    async open(path: string) {
      const request = { url: ORIGIN + path, method: 'GET', mode: extname(path) ? 'cors' : 'navigate' }
      return ((await active('fetch', { request })) as Response).text()
    },
  }
}

const release = (name: string): Files => ({ 'index.html': `첫 화면 ${name}`, [`assets/index-${name}.js`]: `앱 ${name}`, [`assets/Settings-${name}.js`]: `설정 ${name}` })

it.each([
  { name: '새 버전을 잇달아 적용', releases: ['1', '2', '3'], kept: '2', gone: '1' },
  // 기록판에서는 새 버전을 권하지 않아, 적용하기 전에 그다음 버전이 나오는 일이 흔하다.
  { name: '받기만 하고 적용하지 않은 버전이 사이에 있음', releases: ['1', '2', '3'], skipped: '2', kept: '1', gone: '2' },
  { name: '되돌렸다가 새로 배포', releases: ['1', '2', '1', '3'], kept: '1', gone: '2' },
])('새 버전을 켜도 새로고침하지 않은 탭은 바로 앞 버전의 화면을 연다. 더 오래된 것은 지운다 ($name)', async ({ releases, skipped, kept, gone }) => {
  const browser = openBrowser()
  for (const name of releases) {
    const worker = await browser.install(release(name))
    if (name !== skipped) await browser.activate(worker)
  }
  expect(await browser.open('/settings')).toBe('첫 화면 3')
  expect(await browser.open('/assets/Settings-3.js')).toBe('설정 3')
  expect(await browser.open(`/assets/Settings-${kept}.js`)).toBe(`설정 ${kept}`)
  // 저장한 것이 없으면 서버에 묻고, 서버에도 없어 index.html이 온다.
  expect(await browser.open(`/assets/Settings-${gone}.js`)).toBe('첫 화면 3')
})

it('적용하는 사이에 받고 있던 더 새 버전은 지우지 않는다', async () => {
  const browser = openBrowser()
  await browser.activate(await browser.install(release('1')))
  const second = await browser.install(release('2'))
  const third = await browser.install(release('3'))
  await browser.activate(second)
  await browser.activate(third)
  expect(await browser.open('/settings')).toBe('첫 화면 3')
})

describe('배포가 퍼지는 사이 없는 파일 대신 온 index.html', () => {
  it('앱 파일로 저장하지 않는다. 쓰던 버전을 그대로 쓰고 서버가 정상이 되면 다시 받는다', async () => {
    const browser = openBrowser()
    await browser.activate(await browser.install(release('1')))
    const before = browser.cacheNames()
    const early = release('2')
    delete early['assets/Settings-2.js']
    await expect(browser.install(release('2'), early)).rejects.toThrow('/assets/Settings-2.js')
    // 실패한 설치는 반쯤 채운 캐시를 남기지 않는다.
    expect(browser.cacheNames()).toEqual(before)
    expect(await browser.open('/assets/Settings-1.js')).toBe('설정 1')

    await browser.activate(await browser.install(release('2')))
    expect(await browser.open('/assets/Settings-2.js')).toBe('설정 2')
  })

  it('되돌린 배포는 저장해 둔 파일을 다시 받지 않아, 서버에서 파일이 빠져 있어도 실패하지 않는다', async () => {
    const browser = openBrowser()
    await browser.activate(await browser.install(release('1')))
    // 2는 받기만 했다. 그 뒤 1로 되돌리면 브라우저가 1을 새 버전으로 보고 다시 받는다.
    await browser.install(release('2'))
    const early = release('1')
    delete early['assets/Settings-1.js']
    await browser.install(release('1'), early)
    browser.serve({ 'index.html': '서버' })
    expect(await browser.open('/')).toBe('첫 화면 1')
    expect(await browser.open('/assets/Settings-1.js')).toBe('설정 1')
  })

  it('되돌린 배포를 다시 받을 때, 전파가 섞인 서버가 준 다른 버전의 응답으로 저장해 둔 파일을 덮어쓰지 않는다', async () => {
    const browser = openBrowser()
    await browser.activate(await browser.install(release('1')))
    await browser.install(release('2'))
    // sw.js는 1로 되돌았는데 '/'는 아직 2의 index.html을 주는 엣지.
    const rollback = await browser.install(release('1'), { ...release('1'), 'index.html': '첫 화면 2' })
    await browser.activate(rollback)
    expect(await browser.open('/')).toBe('첫 화면 1')
  })

  it('대기하는 동안 자기 캐시가 지워진 뒤 켜져도 남아 있던 다른 캐시를 잘못 지우지 않는다', async () => {
    const browser = openBrowser()
    await browser.activate(await browser.install(release('1')))
    const second = await browser.install(release('2'))
    const secondCache = browser.cacheNames().find((name) => name.startsWith('app-') && name !== browser.cacheNames()[0])!
    browser.dropCache(secondCache)
    await browser.activate(second)
    expect(browser.cacheNames().filter((name) => name.startsWith('app-'))).toHaveLength(1)
  })

  it('글꼴로 저장하지 않는다', async () => {
    const browser = openBrowser()
    await browser.activate(await browser.install(release('1')))
    expect(await browser.open('/assets/font.woff2')).toBe('첫 화면 1')
    browser.serve({ ...release('1'), 'assets/font.woff2': '글꼴' })
    expect(await browser.open('/assets/font.woff2')).toBe('글꼴')
  })
})

// 글꼴 조각은 배포마다 파일 이름이 바뀌어 안 쓰는 것이 지워지지 않고 쌓인다.
it('글꼴 조각이 상한을 넘게 쌓이면 새 버전을 켤 때 통째로 비운다. 넘지 않으면 남긴다', async () => {
  const browser = openBrowser()
  await browser.activate(await browser.install(release('1')))
  browser.serve({ ...release('1'), 'assets/f0.woff2': '글꼴 0' })
  await browser.open('/assets/f0.woff2')
  await browser.activate(await browser.install(release('2')))
  // 상한 아래면 남아서, 서버에서 내려간 글꼴도 저장한 것으로 보여 준다.
  browser.serve(release('2'))
  expect(await browser.open('/assets/f0.woff2')).toBe('글꼴 0')

  const fonts: Files = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`assets/f${i}.woff2`, `글꼴 ${i}`] as const))
  browser.serve({ ...release('2'), ...fonts })
  for (const path of Object.keys(fonts)) await browser.open(`/${path}`)
  await browser.activate(await browser.install(release('3')))
  expect(browser.cacheNames()).not.toContain('fonts-v1')
  // 비워도 쓰는 글꼴은 다음에 열 때 다시 받는다.
  browser.serve({ ...release('3'), 'assets/f0.woff2': '글꼴 0' })
  expect(await browser.open('/assets/f0.woff2')).toBe('글꼴 0')
})
