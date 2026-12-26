// 배포한 주소가 제대로 동작하는지 확인한다. 기본 검사는 데이터를 만들지 않는다. 사용법: node scripts/release-smoke.mjs <주소>
// 단, --verify-ip-limit는 rate_limits 행을 만들고 실행한 IP의 verify 한도(15분에 30회)를 소진하므로, 직후 15분은 그 IP의 로그인 검증이 막힐 수 있다.
// Cloudflare Access로 막은 주소는 서비스 토큰을 아래 두 환경 변수에 넣어야 확인할 수 있다. 이름은 wrangler와 같다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

/** 배포가 잘못됐다는 뜻이 아니라서 다른 문제와 구별한다. */
export const LOGIN_WALL = 'Cloudflare Access의 로그인 화면에 막혀 확인하지 못했습니다. CLOUDFLARE_ACCESS_CLIENT_ID와 CLOUDFLARE_ACCESS_CLIENT_SECRET 환경 변수에 서비스 토큰을 넣고 npm run release:smoke -- <주소>로 다시 확인하세요.'

/** 배포 응답이 저장소의 _headers와 같은 값을 줘야 하는 보안 헤더 */
const SECURITY_HEADERS = ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']
const headersFile = readFileSync(join(import.meta.dirname, '../apps/web/public/_headers'), 'utf8')
const securityHeaders = SECURITY_HEADERS.map((name) => {
  const value = headersFile.match(new RegExp(`^\\s*${name}: (.+)$`, 'm'))?.[1]
  if (!value) throw new Error(`_headers에 ${name}이 없습니다.`)
  return [name, value]
})

async function request(url, init) {
  const { CLOUDFLARE_ACCESS_CLIENT_ID: id, CLOUDFLARE_ACCESS_CLIENT_SECRET: secret } = process.env
  const token = id && secret && { 'cf-access-client-id': id, 'cf-access-client-secret': secret }
  // 다른 곳으로 옮겨 가면 따라가지 않는다. 토큰이 다른 사이트로 나가지 않는다.
  const response = await fetch(url, { ...init, headers: { ...init?.headers, ...token }, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
  return { url, status: response.status, headers: response.headers, body: await response.text() }
}

const isLogin = ({ headers }) => URL.parse(headers.get('location'))?.hostname.endsWith('.cloudflareaccess.com')

const isApp = ({ status, headers, body }) =>
  status === 200 && securityHeaders.every(([name, value]) => headers.get(name) === value) && body.includes('<div id="root">')

/** 없는 파일에도 index.html이 200으로 오므로 종류까지 본다. */
async function hasFiles({ url, body }) {
  const found = await Promise.all(
    [...body.matchAll(/"(\/assets\/[^"]+\.(js|css))"/g)].map(async ([, path, type]) => {
      const { status, headers } = await request(new URL(path, url))
      return status === 200 && headers.get('content-type')?.includes(type === 'js' ? 'javascript' : 'text/css')
    }),
  )
  return found.length > 0 && found.every(Boolean)
}

const checks = [
  ['/', {}, '앱이 열리고 보안 헤더가 저장소와 같음', isApp],
  ['/', {}, '화면에 필요한 js와 css가 모두 있음', hasFiles],
  ['/shoes', {}, '주소를 바로 열어도 앱이 열림', isApp],
  ['/api/v1/health', {}, '서버가 살아 있음', ({ status, body }) => status === 200 && body === '{"status":"ok"}'],
  // 지어낸 세션이라 DB에서 찾아본 뒤에 거절한다. DB를 쓸 수 없으면 500이 나온다.
  ['/api/v1/me', { headers: { cookie: `__Host-session=${'0'.repeat(43)}` } }, 'DB에 없는 세션이면 401', ({ status }) => status === 401],
  ['/api/v1/shoes', {}, '로그인하지 않으면 401', ({ status }) => status === 401],
  // Origin 검사가 먼저이므로 메일을 보내지 않고 끝난다. 위조한 IP 헤더를 넣어도 우회되지 않아야 한다.
  [
    '/api/v1/auth/code',
    {
      method: 'POST',
      headers: {
        origin: 'https://other.invalid',
        'cf-connecting-ip': '127.0.0.1',
        'x-forwarded-for': '127.0.0.1',
        'content-type': 'application/json',
      },
      body: '{}',
    },
    '다른 사이트의 요청은 403',
    ({ status }) => status === 403,
  ],
  // 같은 출처의 빈 본문은 메일을 보내거나 제한 횟수를 쓰기 전에 발송기 설정(RESEND_API_KEY, EMAIL_FROM)을 거친 뒤 400으로 끝난다. 설정이 빠졌으면 503이 나온다.
  [
    '/api/v1/auth/code?smoke=1',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    },
    '메일 발송기가 준비되어 있고 빈 본문은 400',
    ({ status }) => status === 400,
  ],
]

/**
 * 미리보기 환경에서 클라이언트가 보낸 CF-Connecting-IP 헤더로 IP 요청 제한을 피할 수 없는지 확인한다.
 * 형식 검사가 제한 검사보다 먼저라, 형식은 맞지만 없는 코드의 본문을 보내 제한 검사까지 닿게 한다.
 * verify 경로는 메일을 보내지 않으며, IP 제한(15분에 30회)이 걸리는지만 본다.
 */
export async function verifyIpLimit(url, { maxRequests = 31 } = {}) {
  const { origin } = new URL(url)
  const target = new URL('/api/v1/auth/verify', origin)
  for (let i = 1; i <= maxRequests; i += 1) {
    const response = await request(target, {
      method: 'POST',
      headers: {
        origin,
        'cf-connecting-ip': `198.51.100.${(i % 250) + 1}`,
        'x-forwarded-for': `198.51.100.${(i % 250) + 1}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ email: `ip-check-${i}@invalid.example`, code: '000000' }),
    })
    if (isLogin(response)) return [LOGIN_WALL]
    if (response.status === 429) return []
  }
  return ['/api/v1/auth/verify: CF-Connecting-IP 헤더를 바꿔 보냈을 때 IP 요청 제한(429)이 걸리지 않았습니다.']
}

/** 방금 배포한 주소는 잠시 열리지 않을 수 있어 다시 시도한다. */
export async function smoke(url, { attempts = 10, delayMs = 3000 } = {}) {
  const { origin } = new URL(url)
  let problems = []
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const results = await Promise.all(
      checks.map(async ([path, init, expected, passes]) => {
        try {
          const response = await request(new URL(path, origin), init)
          if (isLogin(response)) return LOGIN_WALL
          return (await passes(response)) ? null : `${path}: "${expected}"이 아닙니다 (응답 ${response.status}).`
        } catch (error) {
          return `${path}: 응답이 없습니다 (${error instanceof Error ? error.name : '알 수 없음'}).`
        }
      }),
    )
    if (results.includes(LOGIN_WALL)) return [LOGIN_WALL]
    problems = results.filter(Boolean)
    if (problems.length === 0 || attempt === attempts) break
    await wait(delayMs)
  }
  return problems
}

if (import.meta.main) {
  const [targetUrl, flag] = process.argv.slice(2)
  const problems = [...(await smoke(targetUrl, { attempts: 3 })), ...(flag === '--verify-ip-limit' ? await verifyIpLimit(targetUrl) : [])]
  console.log(problems.length === 0 ? `동작 확인 ${checks.length}가지를 통과했습니다.` : problems.join('\n'))
  if (problems.length > 0) process.exitCode = 1
}
