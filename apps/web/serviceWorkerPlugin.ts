import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformWithOxc } from 'vite'
import type { Plugin } from 'vite'

/**
 * 글꼴은 쓸 때 저장하고, _headers 같은 설정 파일은 주소로 열 수 없다. config는 앱을 배포한 뒤에 바뀌므로 항상 서버에서 읽는다.
 * 점으로 시작하는 파일은 배포에서 빠지고, 화면은 모두 index.html이 그린다.
 */
export const isPrecached = (path: string) =>
  path === 'index.html' || !(/\.(woff2?|html)$|(^|\/)\./.test(path) || path.startsWith('_') || path.startsWith('config/') || path === 'sw.js')

/** 빌드가 끝난 파일 목록을 넣어 dist/sw.js를 만든다. 내용이 하나라도 바뀌면 버전이 달라진다. */
export function serviceWorkerPlugin(source: string): Plugin {
  return {
    name: 'scoreboard:service-worker',
    apply: 'build',
    async writeBundle({ dir }) {
      if (!dir) throw new Error('빌드 폴더를 알 수 없습니다.')
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/'))
        .filter(isPrecached)
        .sort()
      const code = readFileSync(source, 'utf8')
      const version = createHash('sha256').update(code)
      // 저장한 화면에는 응답 헤더도 들어 있다. 헤더만 바꾼 배포도 다시 받아야 새 보안 정책이 적용된다.
      for (const file of [...files, '_headers']) version.update(file).update(readFileSync(join(dir, file)))
      const paths = files.map((file) => (file === 'index.html' ? '/' : `/${file}`))
      const compiled = await transformWithOxc(code, source, {
        define: { __PRECACHE__: JSON.stringify(paths), __VERSION__: JSON.stringify(version.digest('hex').slice(0, 12)) },
      })
      writeFileSync(join(dir, 'sw.js'), compiled.code)
    },
  }
}
