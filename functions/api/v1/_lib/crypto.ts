import type { Env } from './db.ts'
import { ApiError } from './http.ts'

const encoder = new TextEncoder()

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** 비밀값이 없거나 짧으면 거절한다. */
export function requireSecret(env: Env): string {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new ApiError('NOT_CONFIGURED')
  return env.AUTH_SECRET
}

/** 이메일, IP, 6자리 코드처럼 추측할 수 있는 값은 비밀값을 섞어 해시한다. */
export async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
}

export async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

/** 일치하는 앞부분의 길이가 걸린 시간에 드러나지 않게 끝까지 비교한다. */
export function timingSafeEqual(a: string, b: string): boolean {
  let difference = a.length ^ b.length
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

/** 000000~999999. 나머지 연산이 치우치지 않도록 남는 구간의 난수는 버린다. */
export function generateCode(): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000
  const buffer = new Uint32Array(1)
  let value: number
  do {
    value = crypto.getRandomValues(buffer)[0]!
  } while (value >= limit)
  return String(value % 1_000_000).padStart(6, '0')
}

/** 256비트 무작위 값의 base64url 43자 */
export function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
