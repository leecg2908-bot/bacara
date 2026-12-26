// 웹 빌드 결과를 안드로이드 앱에 넣는다. 사용법: npm run android:assets (웹부터 새로 만든다)
// Capacitor CLI(cap copy)는 사용 정보를 밖으로 보내므로 쓰지 않고, 앱이 읽는 파일을 직접 만든다.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/** 앱은 파일을 모두 가지고 있어 서비스 워커를 쓰지 않는다. 헤더 파일은 Cloudflare Pages만 읽는다. */
const WEB_ONLY = ['sw.js', '_headers']
/** meta로 넣으면 브라우저가 무시하는 정책 */
const HEADER_ONLY = /^(frame-ancestors|report-uri|report-to|sandbox)\b/

const CONFIG = {
  loggingBehavior: 'none',
  // 웹의 빌드 대상(es2023)과 스타일이 이 버전부터 모두 된다.
  android: { minWebViewVersion: 111 },
  server: { errorPath: 'update.html' },
  displayFeatures: { polyfill: false },
  plugins: {
    CapacitorCookies: { disabled: true },
    CapacitorHttp: { disabled: true },
    // 앱의 바탕이 어두우므로 상태 표시줄의 글자를 밝게 한다.
    SystemBars: { style: 'DARK' },
  },
}

/** 앱에는 응답 헤더가 없어 같은 보안 정책을 화면 안에 넣는다. */
export function pageForApp(html, headers) {
  const policy = headers.match(/Content-Security-Policy: (.+)/)?.[1].split('; ').filter((rule) => !HEADER_ONLY.test(rule)).join('; ')
  const page = html
    .replace('<meta charset="UTF-8" />', `$&\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    .replace(/(<meta name="viewport" content="[^"]*)"/, '$1, minimum-scale=1, maximum-scale=1"')
  if (!policy || !page.includes('Content-Security-Policy') || !page.includes('maximum-scale=1')) throw new Error('index.html이나 _headers의 모양이 바뀌어 보안 정책과 확대 설정을 넣지 못했다.')
  return page
}

export function copyAssets(root) {
  const dist = join(root, 'apps/web/dist')
  if (!existsSync(join(dist, 'index.html'))) throw new Error('웹 빌드 결과가 없다. 먼저 npm run build를 실행한다.')
  const bundles = join(dist, 'assets')
  if (existsSync(bundles)) {
    for (const file of readdirSync(bundles)) {
      if (file.endsWith('.js') && readFileSync(join(bundles, file), 'utf8').includes('/api/v1/decision')) {
        throw new Error('확률 실험이 켜진 웹 빌드는 안드로이드 앱에 넣을 수 없다. VITE_ENABLE_PREDICTION을 끄고 다시 빌드한다.')
      }
    }
  }
  const page = pageForApp(readFileSync(join(dist, 'index.html'), 'utf8'), readFileSync(join(dist, '_headers'), 'utf8'))

  const assets = join(root, 'apps/android/app/src/main/assets')
  const site = join(assets, 'public')
  rmSync(assets, { recursive: true, force: true })
  cpSync(dist, site, { recursive: true, filter: (path) => !WEB_ONLY.includes(basename(path)) })
  cpSync(join(root, 'apps/android/update.html'), join(site, 'update.html'))
  writeFileSync(join(site, 'index.html'), page)
  writeFileSync(join(assets, 'capacitor.config.json'), JSON.stringify(CONFIG, null, 2))
  writeFileSync(join(assets, 'capacitor.plugins.json'), '[]')
}

if (import.meta.main) {
  try {
    if (process.env.VITE_ENABLE_CAPTURE === 'true' || process.env.VITE_ENABLE_PREDICTION === 'true') {
      throw new Error('VITE_ENABLE_CAPTURE나 VITE_ENABLE_PREDICTION이 켜진 셸에서는 안드로이드 에셋을 만들지 않는다.')
    }
    copyAssets(join(import.meta.dirname, '..'))
    console.log('apps/web/dist를 apps/android에 넣었다.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
