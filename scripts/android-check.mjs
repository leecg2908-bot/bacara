// 안드로이드 앱의 단위 시험, 라이선스 검사, 디버그·릴리스 빌드. 사용법: npm run android:check (옛 웹이 들어가지 않게 웹부터 새로 만든다)
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const exists = (path) => Boolean(path) && existsSync(path)

/** assembleRelease는 기기에 바로 넣는 APK, bundleRelease는 Google Play에 올리는 묶음(.aab)이다. */
export const tasks = [':app:testDebugUnitTest', ':app:checkLicenses', ':app:assembleDebug', ':app:assembleRelease', ':app:bundleRelease']

/** 앱을 만들기 전에 갖춰야 하는데 빠진 것 */
export function missingTools(root, env) {
  const missing = []
  if (!exists(env.JAVA_HOME)) missing.push('JAVA_HOME: JDK 21 이상이 있는 폴더를 적는다.')
  if (!exists(env.ANDROID_HOME)) missing.push('ANDROID_HOME: 안드로이드 SDK(플랫폼 37, 빌드 도구 37)가 있는 폴더를 적는다.')
  if (!exists(join(root, 'apps/android/app/src/main/assets/public/index.html'))) missing.push('앱에 넣을 웹이 없다. 먼저 npm run android:assets를 실행한다.')
  return missing
}

if (import.meta.main) {
  const root = join(import.meta.dirname, '..')
  const missing = missingTools(root, process.env)
  if (missing.length > 0) {
    console.error(['안드로이드 앱을 만들 수 없다.', ...missing].join('\n- '))
    process.exitCode = 1
  } else {
    const { status } = spawnSync('./gradlew', ['--console=plain', ...tasks], { cwd: join(root, 'apps/android'), stdio: 'inherit' })
    process.exitCode = status ?? 1
  }
}
