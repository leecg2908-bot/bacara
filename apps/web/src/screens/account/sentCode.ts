// 코드를 보낸 이메일. 메일을 보고 오는 동안 브라우저나 앱이 화면을 다시 열어도 받은 코드를 넣을 수 있게 잠시 둔다.
// 코드는 두지 않는다. 쓰거나 이메일을 바꾸면 지우고, 시간이 지난 것은 읽을 때 지운다.
const KEY = 'baccarat-scoreboard:sent-code'

export interface SentCode {
  email: string
  expiresAt: number
}

export function readSentCode(): SentCode | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SentCode> | null
    if (typeof value?.email === 'string' && typeof value.expiresAt === 'number' && value.expiresAt > Date.now()) return value as SentCode
    localStorage.removeItem(KEY)
  } catch {
    // 저장을 막은 브라우저에서는 화면을 떠나지 않는 동안만 이어진다.
  }
  return null
}

export function writeSentCode(value: SentCode | null): void {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value))
    else localStorage.removeItem(KEY)
  } catch {
    // 위와 같다.
  }
}
