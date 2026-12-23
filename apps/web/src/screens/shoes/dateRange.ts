// 날짜 필터. URL의 from, to는 기기 시간대의 날짜(YYYY-MM-DD)다.
export interface DateRange {
  from: string
  to: string
}

const pad = (value: number) => String(value).padStart(2, '0')

export function localDay(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 달력에 있는 날짜만 받는다. 아니면 빈 문자열. */
function parseDay(value: string | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!match) return ''
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? match[0] : ''
}

export function readRange(search: string): DateRange {
  const params = new URLSearchParams(search)
  return { from: parseDay(params.get('from')), to: parseDay(params.get('to')) }
}

/** 다른 매개변수는 그대로 두고 from, to만 바꾼다. */
export function writeRange(search: string, { from, to }: DateRange): string {
  const params = new URLSearchParams(search)
  for (const [key, value] of [['from', from], ['to', to]] as const) {
    if (value) params.set(key, value)
    else params.delete(key)
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function inRange(ms: number, { from, to }: DateRange): boolean {
  const day = localDay(ms)
  return (!from || day >= from) && (!to || day <= to)
}
