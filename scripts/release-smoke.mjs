// 배포한 주소가 제대로 동작하는지 확인한다. 데이터를 만들지 않는다. 사용법: node scripts/release-smoke.mjs <주소>
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const isApp = async (response) =>
  response.status === 200 &&
  (response.headers.get('content-security-policy') ?? '').startsWith("default-src 'none'") &&
  response.headers.get('x-content-type-options') === 'nosniff' &&
  (await response.text()).includes('<div id="root">')

const checks = [
  ['/', {}, '앱이 열리고 보안 헤더가 있음', isApp],
  ['/shoes', {}, '주소를 바로 열어도 앱이 열림', isApp],
  ['/api/v1/health', {}, '서버가 살아 있음', async (response) => response.status === 200 && (await response.text()) === '{"status":"ok"}'],
  ['/api/v1/me', {}, '로그인하지 않으면 401', async ({ status }) => status === 401],
  ['/api/v1/shoes', {}, '로그인하지 않으면 401', async ({ status }) => status === 401],
  // Origin 검사가 먼저이므로 메일을 보내지 않고 끝난다.
  ['/api/v1/auth/code', { method: 'POST', headers: { origin: 'https://other.invalid', 'content-type': 'application/json' }, body: '{}' }, '다른 사이트의 요청은 403', async ({ status }) => status === 403],
]

/** 방금 배포한 주소는 잠시 열리지 않을 수 있어 다시 시도한다. */
export async function smoke(url, { attempts = 10, delayMs = 3000 } = {}) {
  let problems = []
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const results = await Promise.all(
      checks.map(async ([path, init, expected, passes]) => {
        try {
          const response = await fetch(new URL(path, url), { ...init, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
          return (await passes(response)) ? null : `${path}: "${expected}"이 아닙니다 (응답 ${response.status}).`
        } catch (error) {
          return `${path}: 응답이 없습니다 (${error instanceof Error ? error.name : '알 수 없음'}).`
        }
      }),
    )
    problems = results.filter(Boolean)
    if (problems.length === 0 || attempt === attempts) break
    await wait(delayMs)
  }
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = await smoke(process.argv[2], { attempts: 3 })
  console.log(problems.length === 0 ? `동작 확인 ${checks.length}가지를 통과했습니다.` : problems.join('\n'))
  if (problems.length > 0) process.exitCode = 1
}
