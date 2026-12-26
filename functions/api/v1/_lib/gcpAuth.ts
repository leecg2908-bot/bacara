// Vertex AI 호출용 Google 서비스 계정 액세스 토큰. JWT(RS256)를 서명해 토큰으로 교환한다.
import type { Env } from './db.ts'
import { ApiError } from './http.ts'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
/** 만료 직전에 쓰다 거절당하지 않게 남기는 여유 */
const MARGIN_MS = 60_000

let cached: { cacheKey: string; token: string; expiresAt: number } | undefined
let inFlight: { cacheKey: string; promise: Promise<string> } | undefined

function base64Url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  let binary = ''
  for (const byte of raw) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/** 환경 변수에는 개행이 `\n` 두 글자로 들어 있거나 앞뒤 따옴표가 붙어 있을 수 있다. */
function pemToDer(pem: string): ArrayBuffer {
  const unquoted = pem.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').replaceAll('\\n', '\n')
  const block = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(unquoted)
  const body = (block ? block[1]! : unquoted).replaceAll(/\s+/g, '')
  if (body.length === 0) throw new Error('empty key')
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes.buffer
}

async function signJwt(email: string, privateKey: string, nowSeconds: number): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64Url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: nowSeconds, exp: nowSeconds + 3600 }))
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`))
  return `${header}.${claims}.${base64Url(new Uint8Array(signature))}`
}

export function hasGcpConfig(env: Env): env is Env & { GCP_PROJECT_ID: string; GCP_CLIENT_EMAIL: string; GCP_PRIVATE_KEY: string } {
  return Boolean(env.GCP_PROJECT_ID && env.GCP_CLIENT_EMAIL && env.GCP_PRIVATE_KEY)
}

/** 모든 실패는 DECISION_UNAVAILABLE이다. 키나 응답 내용은 오류에 담지 않는다. */
export async function getAccessToken(env: Env & { GCP_CLIENT_EMAIL: string; GCP_PRIVATE_KEY: string }): Promise<string> {
  const now = Date.now()
  const cacheKey = `${env.GCP_CLIENT_EMAIL}\0${env.GCP_PRIVATE_KEY}`
  if (cached && cached.cacheKey === cacheKey && cached.expiresAt - MARGIN_MS > now) return cached.token
  if (inFlight && inFlight.cacheKey === cacheKey) return inFlight.promise

  const request = (async () => {
    try {
      const issuedAt = Date.now()
      const assertion = await signJwt(env.GCP_CLIENT_EMAIL, env.GCP_PRIVATE_KEY, Math.floor(issuedAt / 1000))
      const response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error('token')
      const data = (await response.json()) as { access_token?: unknown; expires_in?: unknown }
      if (typeof data.access_token !== 'string' || data.access_token === '') throw new Error('token')
      const seconds = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600
      cached = { cacheKey, token: data.access_token, expiresAt: issuedAt + seconds * 1000 }
      return cached.token
    } catch {
      throw new ApiError('DECISION_UNAVAILABLE')
    } finally {
      if (inFlight?.cacheKey === cacheKey) inFlight = undefined
    }
  })()

  inFlight = { cacheKey, promise: request }
  return request
}

/** 시험에서 토큰 캐시를 비운다. */
export function resetAccessTokenCache(): void {
  cached = undefined
  inFlight = undefined
}
