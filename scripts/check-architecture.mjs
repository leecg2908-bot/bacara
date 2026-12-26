// 구조 참고: https://github.com/tony070926-sudo/nine-road-baccarat-lab scripts/check-architecture.mjs (커밋 a5e2bb3, MIT)
// 패키지 경계 검사(코딩 규칙 2장). 사용법: node scripts/check-architecture.mjs [검사할 저장소 루트]
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

const root = resolve(process.argv[2] ?? join(import.meta.dirname, '..'))

const sourcePattern = /\.[cm]?[jt]sx?$/
/** 배포되지 않는 것: 시험과 시험 준비 파일(vitest의 setupFiles) */
const testPattern = /(\.(test|spec|verify)|\/testing\/setup)(\.[cm]?[jt]sx?)?$/
/** 어디에 있든 .gitignore에 걸리는 폴더 */
const skippedNames = new Set(['node_modules', 'dist', 'coverage', '.wrangler'])
/** 안드로이드의 빌드 결과와 복사한 웹. 다른 곳에 있는 같은 이름의 폴더는 소스다. */
const skippedPaths = new Set(['.gradle', 'build', 'app/build', 'app/src/main/assets'].map((path) => join(root, 'apps/android', path)))

const reactPackage = /^(react($|-)|@react|scheduler$|@types\/react)/
const cloudflarePackage = /^(wrangler$|miniflare$|@cloudflare\/)/

const domGlobals = new Set([
  'window', 'document', 'navigator', 'location', 'history', 'screen', 'self', 'globalThis',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'Window', 'Document', 'Element', 'Node',
  'ImageData', 'ImageBitmap', 'createImageBitmap', 'OffscreenCanvas', 'Image', 'Worker',
  'requestAnimationFrame', 'MutationObserver', 'ResizeObserver',
])
const domGlobalPattern = /^(HTML|SVG)\w*Element$/
const networkGlobals = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'RTCPeerConnection'])

function readManifest(home) {
  const path = join(root, home, 'package.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}
/** 배포되는 코드는 dependencies에 적은 것만 쓴다. 라이선스 검사가 나머지는 개발 도구로 보고 느슨하게 본다. */
const deployed = (home) => Object.keys(readManifest(home).dependencies ?? {})
const webPackages = deployed('apps/web')
const functionsPackages = deployed('.')

const layers = [
  {
    name: 'core',
    home: 'packages/core',
    scan: 'packages/core',
    // core는 자기 폴더 밖의 어떤 것도 가져오지 않는다.
    sealed: true,
    allowsPackage: (name) => name === '@scoreboard/core',
    noJsx: true,
    forbidsGlobal: (name) =>
      domGlobals.has(name) || domGlobalPattern.test(name) || networkGlobals.has(name) ||
      // Intl.DateTimeFormat은 인자 없이 부르면 현재 시각을 적는다.
      ['performance', 'crypto', 'Temporal', 'Intl', 'process'].includes(name),
    pureTime: true,
  },
  {
    name: 'vision',
    home: 'packages/vision',
    scan: 'packages/vision',
    allowsPackage: (name) => name === '@scoreboard/core' || name === '@scoreboard/vision',
    noJsx: true,
    forbidsGlobal: (name) => domGlobals.has(name) || domGlobalPattern.test(name) || networkGlobals.has(name),
  },
  {
    name: 'web',
    home: 'apps/web',
    scan: 'apps/web/src',
    allowsPackage: (name) => webPackages.includes(name) && !cloudflarePackage.test(name),
    forbidsGlobal: (name) => name === 'D1Database',
  },
  {
    name: 'android',
    home: 'apps/android',
    scan: 'apps/android',
    allowsPackage: (name) => !name.startsWith('@scoreboard/'),
  },
  {
    name: 'functions',
    home: 'functions',
    scan: 'functions',
    allowsPackage: (name) =>
      name === '@scoreboard/core' || (functionsPackages.includes(name) && !name.startsWith('@scoreboard/') && !reactPackage.test(name)),
    noJsx: true,
  },
  {
    name: 'workers',
    home: 'workers',
    scan: 'workers',
    allowsPackage: () => false,
    noJsx: true,
  },
]

function sourceFiles(directory) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return skippedNames.has(entry.name) || skippedPaths.has(path) ? [] : sourceFiles(path)
    return sourcePattern.test(entry.name) && !testPattern.test(path) ? [path] : []
  })
}

const isInside = (path, directory) => path === directory || path.startsWith(directory + sep)

/** 문제가 있으면 이유를, 없으면 null을 돌려준다. */
function importProblem(layer, file, specifier) {
  if (specifier.startsWith('.') || specifier.startsWith('/')) {
    const home = join(root, layer.home)
    const bare = specifier.replace(/[?#].*$/, '')
    // Vite에서 '/'로 시작하는 경로는 앱 폴더 기준이다.
    const target = bare.startsWith('/') ? join(home, bare) : resolve(dirname(file), bare)
    if (testPattern.test(target)) return '테스트 파일은 가져올 수 없다'
    if (isInside(target, home)) return null
    const otherArea = ['packages', 'apps', 'functions', 'workers', 'migrations', 'node_modules']
      .some((area) => isInside(target, join(root, area)))
    return layer.sealed || otherArea ? '상대 경로로 패키지 밖을 가져올 수 없다' : null
  }
  const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  return layer.allowsPackage(name) ? null : '허용되지 않는 의존성이다'
}

/** import, export from, 부수효과 import, 동적 import, require, import() 타입의 대상 */
function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier
  if (ts.isExternalModuleReference(node)) return node.expression
  if (ts.isImportTypeNode(node)) return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument
  if (!ts.isCallExpression(node)) return undefined
  const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
  const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'
  return isImport || isRequire ? node.arguments[0] : undefined
}

/** 값이나 타입을 참조하는 자리가 아닌, 멤버 이름 자리의 식별자 */
function isMemberName(node) {
  const parent = node.parent
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    ((ts.isBindingElement(parent) || ts.isImportSpecifier(parent)) && parent.propertyName === node) ||
    ts.isJsxAttribute(parent) ||
    ts.isMetaProperty(parent)
  )
}

/** declare는 새로 만들지 않고 이미 있는 전역의 타입만 적는다. */
const isDeclare = (node) => node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DeclareKeyword)

/** 이 파일에서 만들지 않은 이름, 곧 실행 환경의 전역을 가리키는지 */
function isGlobalReference(checker, sourceFile, node) {
  if (isMemberName(node)) return false
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node)
  return !symbol?.declarations?.some((declaration) => declaration.getSourceFile() === sourceFile && !ts.findAncestor(declaration, isDeclare))
}

/** Date와 Math는 일부만 허용한다. 별칭이나 구조 분해로 빠져나가지 못하게 나머지 사용은 모두 막는다. */
function timeOrRandomProblem(node) {
  const parent = node.parent
  let member
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) member = parent.name.text
  if (ts.isElementAccessExpression(parent) && parent.expression === node) {
    if (ts.isStringLiteralLike(parent.argumentExpression)) member = parent.argumentExpression.text
  }
  if (ts.isTypeReferenceNode(parent)) return null
  if (node.text === 'Math') return member && member !== 'random' ? null : '난수를 쓸 수 없다 (Math.random)'
  if (member === 'UTC' || member === 'parse') return null
  if (ts.isNewExpression(parent) && parent.expression === node && parent.arguments?.length) return null
  if (ts.isBinaryExpression(parent) && parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) return null
  return '현재 시각을 쓸 수 없다 (Date.now, new Date())'
}

function checkFile(layer, checker, sourceFile, report) {
  const file = sourceFile.fileName
  for (const reference of [...sourceFile.libReferenceDirectives, ...sourceFile.typeReferenceDirectives]) {
    const isDom = /^(dom|webworker)/i.test(reference.fileName)
    if ((isDom && layer.noJsx && layer.name !== 'functions') || (layer.sealed && !isDom)) {
      report(reference.pos, `reference 지시문 ${reference.fileName}을 쓸 수 없다`)
    }
  }

  const visit = (node) => {
    const target = moduleSpecifier(node)
    if (target) {
      // 템플릿 문자열은 고정된 앞부분으로 판단한다. 그 밖의 계산된 경로는 확인할 수 없으므로 막는다.
      const specifier = ts.isStringLiteralLike(target)
        ? target.text
        : ts.isTemplateExpression(target) && target.head.text.includes('/') ? target.head.text : null
      const problem = specifier === null ? '경로를 확인할 수 없는 import다' : importProblem(layer, file, specifier)
      if (problem) report(node.getStart(sourceFile), `${specifier ?? target.getText(sourceFile)}: ${problem}`)
    }

    if (layer.noJsx && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))) {
      report(node.getStart(sourceFile), 'JSX(React)를 쓸 수 없다')
    }

    if (ts.isIdentifier(node)) {
      const name = node.text
      const timed = layer.pureTime && (name === 'Date' || name === 'Math')
      if ((timed || layer.forbidsGlobal?.(name)) && isGlobalReference(checker, sourceFile, node)) {
        const problem = timed ? timeOrRandomProblem(node) : `전역 ${name}을 쓸 수 없다`
        if (problem) report(node.getStart(sourceFile), problem)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

/** core와 vision은 package.json에도 다른 의존성을 적지 않는다. */
function checkManifest(layer, violations) {
  const manifest = readManifest(layer.home)
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      if (!layer.allowsPackage(name)) violations.push(`${layer.home}/package.json (${layer.name}) ${field}의 ${name}: 허용되지 않는 의존성이다`)
    }
  }
}

const violations = []
if (!existsSync(join(root, 'packages/core'))) violations.push(`packages/core가 없다. 검사 대상 폴더를 확인한다: ${root}`)

const scanned = layers.map((layer) => ({ layer, files: sourceFiles(join(root, layer.scan)) }))
const program = ts.createProgram(
  scanned.flatMap(({ files }) => files),
  { allowJs: true, noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext },
)
const checker = program.getTypeChecker()

for (const { layer, files } of scanned) {
  if (layer.name === 'core' || layer.name === 'vision') checkManifest(layer, violations)
  for (const file of files) {
    const sourceFile = program.getSourceFile(file)
    const report = (position, message) => {
      const { line } = sourceFile.getLineAndCharacterOfPosition(position)
      violations.push(`${relative(root, file)}:${line + 1} (${layer.name}) ${message}`)
    }
    if (program.getSyntacticDiagnostics(sourceFile).length > 0) report(0, '문법 오류가 있어 검사할 수 없다')
    checkFile(layer, checker, sourceFile, report)
  }
}

if (violations.length > 0) {
  console.error('Architecture checks failed:\n')
  for (const violation of violations) console.error(`- ${violation}`)
  process.exitCode = 1
} else {
  const count = scanned.reduce((sum, { files }) => sum + files.length, 0)
  console.log(`Architecture checks passed (${count} files).`)
}
