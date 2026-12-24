import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isPrecached, serviceWorkerPlugin } from './serviceWorkerPlugin.ts'

it('앱 파일만 미리 저장하고, 배포 뒤에 바뀌는 설정 파일은 저장하지 않는다', () => {
  const files = ['index.html', 'assets/index-1.js', 'assets/screen.worker-1.js', 'assets/font.woff2', '_headers', 'sw.js', 'config/profiles.json']
  expect(files.filter(isPrecached)).toEqual(['index.html', 'assets/index-1.js', 'assets/screen.worker-1.js'])
  // 브라우저나 중간 서버가 옛 파일을 주면 문제가 생긴 화면 프로필을 끌 수 없다.
  expect(readFileSync(join(import.meta.dirname, 'public/_headers'), 'utf8')).toMatch(/^\/config\/\*\n {2}Cache-Control: no-cache$/m)
})

it('서버가 그 파일로 답하지 않는 것은 목록에 넣지 않는다. 하나라도 있으면 새 버전을 설치하지 못한다', () => {
  // 점으로 시작하는 파일은 배포할 때 빠지고, 다른 html은 다른 주소로 옮겨진다.
  expect(['.DS_Store', 'assets/.DS_Store', '404.html', 'help/index.html'].filter(isPrecached)).toEqual([])
})

it('설치 정보가 가리키는 아이콘이 모두 있고, 적은 크기와 같다', () => {
  const at = (path: string) => join(import.meta.dirname, 'public', path)
  const page = readFileSync(join(import.meta.dirname, 'index.html'), 'utf8')
  expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
  const manifest = JSON.parse(readFileSync(at('manifest.webmanifest'), 'utf8')) as { theme_color: string; icons: { src: string; sizes: string; purpose: string }[] }
  expect(page).toContain(`<meta name="theme-color" content="${manifest.theme_color}" />`)
  // 크롬은 192와 512가 모두 있어야 설치를 권한다.
  expect(manifest.icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable'])
  for (const { src, sizes } of [...manifest.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180' }]) {
    const png = readFileSync(at(src))
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, src).toBe(sizes)
  }
  expect(['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon.svg'].filter(isPrecached)).toHaveLength(3)
})

it('보안 헤더만 바꾼 배포도 새 버전으로 만든다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'service-worker-'))
  const build = async (headers: string) => {
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div>')
    writeFileSync(join(dir, '_headers'), headers)
    const { writeBundle } = serviceWorkerPlugin(join(import.meta.dirname, 'src/sw.ts'))
    await (writeBundle as unknown as (options: { dir: string }) => Promise<void>)({ dir })
    return readFileSync(join(dir, 'sw.js'), 'utf8')
  }
  try {
    const first = await build("img-src 'self' data:")
    expect(await build("img-src 'self' data:")).toBe(first)
    expect(await build("img-src 'self'")).not.toBe(first)
    expect(first).not.toContain('_headers')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
