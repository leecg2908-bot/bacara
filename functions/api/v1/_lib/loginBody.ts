import { ApiError } from './http.ts'

export const LOGIN_BODY_BYTES = 4096

// DB의 lower()는 ASCII만 바꾸므로 ASCII 주소만 받는다.
const EMAIL = /^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/

export function readEmail(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !EMAIL.test(email)) throw new ApiError('INVALID_REQUEST')
  return email
}
