import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { missingTools, tasks } from './android-check.mjs'

const here = import.meta.dirname

function repoWithAssets() {
  const root = mkdtempSync(join(tmpdir(), 'android-check-'))
  const site = join(root, 'apps/android/app/src/main/assets/public')
  mkdirSync(site, { recursive: true })
  writeFileSync(join(site, 'index.html'), '')
  return root
}

describe('안드로이드 앱을 만들 준비', () => {
  it('다 갖췄으면 빠진 것이 없다', () => {
    expect(missingTools(repoWithAssets(), { JAVA_HOME: here, ANDROID_HOME: here })).toEqual([])
  })

  it.each(['JAVA_HOME', 'ANDROID_HOME'])('%s가 없거나 없는 폴더를 가리키면 알린다', (name) => {
    const env = { JAVA_HOME: here, ANDROID_HOME: here }
    for (const value of [undefined, '', '/없는/폴더']) {
      expect(missingTools(repoWithAssets(), { ...env, [name]: value })).toEqual([expect.stringContaining(name)])
    }
  })

  it('스토어에 올릴 묶음(.aab)까지 만들어 본다', () => {
    expect(tasks).toEqual([':app:testDebugUnitTest', ':app:checkLicenses', ':app:assembleDebug', ':app:assembleRelease', ':app:bundleRelease'])
  })

  it('웹을 아직 넣지 않았으면 넣는 명령을 알린다', () => {
    const root = mkdtempSync(join(tmpdir(), 'android-check-'))
    expect(missingTools(root, { JAVA_HOME: here, ANDROID_HOME: here })).toEqual([expect.stringContaining('npm run android:assets')])
  })
})
