// 복기실을 HTML 한 파일로 묶는다. 사용법: npm run replay:build → replay-lab/dist/Bacara.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'vite'

const here = import.meta.dirname
const read = (path) => readFileSync(join(here, path), 'utf8')

export async function buildPage() {
  const [{ output }] = await build({
    configFile: false,
    envFile: false,
    root: here,
    logLevel: 'error',
    build: { write: false, target: 'es2022', lib: { entry: 'app.js', formats: ['iife'], name: 'ReplayLab' } },
  })
  const parts = {
    STYLE: `${read('style.css')}${read('font.css')}`,
    // 글 안의 </script>가 스크립트를 끝내지 않게 한다.
    APP: `/* nine-road-baccarat-lab\n${read('../LICENSES/nine-road-baccarat-lab.txt')}*/\n${output[0].code.replaceAll('</script', '<\\/script')}`,
  }
  return read('page.html').replace(/\/\*(STYLE|APP)\*\//g, (_, name) => parts[name])
}

if (import.meta.main) {
  mkdirSync(join(here, 'dist'), { recursive: true })
  writeFileSync(join(here, 'dist/Bacara.html'), await buildPage())
}
