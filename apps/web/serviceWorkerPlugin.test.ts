import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isPrecached } from './serviceWorkerPlugin.ts'

it('앱 파일만 미리 저장하고, 배포 뒤에 바뀌는 설정 파일은 저장하지 않는다', () => {
  const files = ['index.html', 'assets/index-1.js', 'assets/screen.worker-1.js', 'assets/font.woff2', '_headers', 'sw.js', 'config/profiles.json']
  expect(files.filter(isPrecached)).toEqual(['index.html', 'assets/index-1.js', 'assets/screen.worker-1.js'])
  // 브라우저나 중간 서버가 옛 파일을 주면 문제가 생긴 화면 프로필을 끌 수 없다.
  expect(readFileSync(join(import.meta.dirname, 'public/_headers'), 'utf8')).toMatch(/^\/config\/\*\n {2}Cache-Control: no-cache$/m)
})
