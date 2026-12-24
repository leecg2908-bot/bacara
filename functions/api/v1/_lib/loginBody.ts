import { ApiError } from './http.ts'

export const LOGIN_BODY_BYTES = 4096

// DB의 lower()는 ASCII만 바꾸므로 ASCII 주소만 받는다. 따옴표, 꺾쇠, 쉼표는 메일 서비스가 다른 주소나 여러 주소로 읽을 수 있어 받지 않는다.
const ATOM = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+"
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const EMAIL = new RegExp(`^(?=[^@]{1,64}@)${ATOM}(?:\\.${ATOM})*@${LABEL}(?:\\.${LABEL})+$`)

export function readEmail(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !EMAIL.test(email)) throw new ApiError('INVALID_REQUEST')
  return email
}
