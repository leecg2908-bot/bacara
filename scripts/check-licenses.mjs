// 의존성 라이선스 허용 목록 검사(코딩 규칙 9장). 사용법: node scripts/check-licenses.mjs [검사할 저장소 루트]
// package-lock.json의 모든 패키지를 본다. 설치된 패키지는 그 package.json의 값도 함께 확인하고,
// 현재 OS에 설치되지 않은 선택 의존성은 lock 파일의 값으로 판단한다.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] ?? join(import.meta.dirname, '..'))

const allowed = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0'])

// 개발 도구 전용 예외. 배포 의존성에는 적용하지 않는다. 패키지 이름을 하나씩 적는다.
const developmentExceptions = [
  {
    licenses: ['MPL-2.0'],
    reason: '접근성 검사 도구. 테스트에서만 실행하고 배포물에 넣지 않으며 수정하지 않는다.',
    packages: ['axe-core', '@axe-core/playwright'],
  },
  {
    licenses: ['MPL-2.0'],
    reason: 'Vite가 빌드할 때 쓰는 CSS 변환기. 빌드 결과에 라이브러리 코드가 들어가지 않는다.',
    packages: [
      'lightningcss',
      ...['android-arm64', 'darwin-arm64', 'darwin-x64', 'freebsd-x64', 'linux-arm-gnueabihf', 'linux-arm64-gnu',
        'linux-arm64-musl', 'linux-x64-gnu', 'linux-x64-musl', 'win32-arm64-msvc', 'win32-x64-msvc']
        .map((platform) => `lightningcss-${platform}`),
    ],
  },
  {
    licenses: ['CC-BY-4.0'],
    reason: '브라우저 지원 데이터. 개발 도구가 읽기만 하고 배포하지 않는다.',
    packages: ['caniuse-lite'],
  },
  {
    licenses: ['LGPL-3.0-or-later'],
    reason: 'wrangler의 로컬 실행기(miniflare)가 쓰는 sharp의 이미지 처리 바이너리. 개발 PC와 CI에서만 쓰고 배포하지 않는다.',
    packages: [
      ...['darwin-arm64', 'darwin-x64', 'linux-arm', 'linux-arm64', 'linux-ppc64', 'linux-riscv64', 'linux-s390x',
        'linux-x64', 'linuxmusl-arm64', 'linuxmusl-x64']
        .map((platform) => `@img/sharp-libvips-${platform}`),
      ...['wasm32', 'win32-arm64', 'win32-ia32', 'win32-x64'].map((platform) => `@img/sharp-${platform}`),
    ],
  },
]

// 배포물에 넣는 글꼴. OFL은 글꼴 파일에만 적용되고 앱 코드에는 영향이 없다. 원문을 LICENSES/에 둔다.
const fontExceptions = [
  {
    licenses: ['OFL-1.1'],
    reason: '화면 글꼴. 글꼴 파일만 배포하고 라이선스 원문을 함께 싣는다.',
    packages: ['pretendard', '@fontsource-variable/noto-sans-sc'],
  },
]

/** SPDX 식을 판단한다. OR는 하나, AND는 모두 허용돼야 한다. 읽을 수 없는 식은 거절한다. */
function isAllowed(expression, licenses) {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? []
  let position = 0
  let broken = false
  const atom = () => {
    const token = tokens[position++]
    if (token === '(') {
      const value = either()
      if (tokens[position++] !== ')') broken = true
      return value
    }
    if (token === undefined || token === ')') broken = true
    // WITH 예외 조항은 따로 허용하지 않는다.
    if (tokens[position] === 'WITH') {
      position += 2
      return false
    }
    return licenses.has(token)
  }
  const both = () => {
    let value = atom()
    while (tokens[position] === 'AND') {
      position++
      value = atom() && value
    }
    return value
  }
  const either = () => {
    let value = both()
    while (tokens[position] === 'OR') {
      position++
      value = both() || value
    }
    return value
  }
  const value = either()
  return value && !broken && position === tokens.length
}

/** package.json과 lock 파일의 license, 옛 형식 licenses 배열을 SPDX 식 하나로 만든다. */
function licenseOf(manifest) {
  const value = manifest.license ?? manifest.licenses
  if (Array.isArray(value)) return value.map((item) => item?.type ?? item).join(' OR ') || undefined
  return typeof value === 'object' ? value?.type : value
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

function check() {
  const { packages } = readJson(join(root, 'package-lock.json'))
  if (!packages) return { errors: ['package-lock.json에 packages가 없다 (lockfileVersion 2 이상이 필요하다)'] }

  // 우리 작업 공간은 검사 대상이 아니다. node_modules의 link 항목이 가리키는 곳 중 workspaces에 속한 것만 뺀다.
  const workspaces = [readJson(join(root, 'package.json')).workspaces ?? []].flat()
  const isWorkspace = (path) =>
    workspaces.some((pattern) =>
      pattern.endsWith('/*')
        ? path.startsWith(pattern.slice(0, -1)) && !path.slice(pattern.length - 1).includes('/')
        : path === pattern)

  const errors = []
  const usedExceptions = []
  let count = 0
  for (const [path, entry] of Object.entries(packages)) {
    if (path === '' || entry.link || isWorkspace(path)) continue
    count++
    const name = entry.name ?? path.split('node_modules/').at(-1)
    // devOptional은 배포 의존성의 선택 의존성일 수 있으므로 배포 쪽으로 본다.
    const development = entry.dev === true
    const kind = development ? '개발' : '배포'

    const manifestPath = join(root, path, 'package.json')
    const found = [licenseOf(entry)]
    if (existsSync(manifestPath)) found.push(licenseOf(readJson(manifestPath)))
    const expressions = [...new Set(found.filter((value) => typeof value === 'string'))]
    if (expressions.length === 0) {
      errors.push(`${name} (${kind}): 라이선스를 알 수 없다`)
      continue
    }

    for (const expression of expressions) {
      if (isAllowed(expression, allowed)) continue
      const group = [...fontExceptions, ...(development ? developmentExceptions : [])]
      const exception = group.find((item) => item.packages.includes(name))
      if (exception && isAllowed(expression, new Set([...allowed, ...exception.licenses]))) {
        usedExceptions.push({ name, expression, reason: exception.reason })
        continue
      }
      errors.push(`${name} (${kind}): ${expression}`)
    }
  }
  return { errors, usedExceptions, count }
}

const { errors, usedExceptions = [], count } = check()
if (errors.length > 0) {
  console.error('License checks failed:\n')
  for (const error of errors) console.error(`- ${error}`)
  process.exitCode = 1
} else {
  for (const reason of new Set(usedExceptions.map((item) => item.reason))) {
    const names = usedExceptions.filter((item) => item.reason === reason).map((item) => item.name)
    const label = fontExceptions.some((item) => item.reason === reason) ? '글꼴' : '개발 도구'
    console.log(`${label} 예외 ${names.length}개: ${reason}`)
  }
  console.log(`License checks passed (${count} packages).`)
}
