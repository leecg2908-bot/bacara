import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createI18n } from './useI18n.ts'

beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 5, 1) }))
afterEach(() => vi.useRealTimers())

const at = (year: number) => new Date(year, 0, 5, 14, 30).getTime()

it.each([
  ['ko', '1월 5일 14:30', '2025년 1월 5일 14:30'],
  ['en', 'Jan 5, 14:30', 'Jan 5, 2025, 14:30'],
  ['zh-Hans', '1月5日 14:30', '2025年1月5日 14:30'],
] as const)('%s: 올해가 아닌 날짜에는 연도를 붙여, 해가 다른 슈의 이름이 겹치지 않는다', (locale, thisYear, lastYear) => {
  const { dateTime, shoeName } = createI18n(locale)
  expect([dateTime(at(2026)), dateTime(at(2025))]).toEqual([thisYear, lastYear])
  expect(shoeName({ title: '', startedAt: at(2026) })).toContain(thisYear)
  expect(shoeName({ title: '', startedAt: at(2025) })).toContain(lastYear)
  expect(shoeName({ title: '3번 테이블', startedAt: at(2025) })).toBe('3번 테이블')
})
