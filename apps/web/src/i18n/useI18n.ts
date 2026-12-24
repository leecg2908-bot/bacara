import { useMemo } from 'react'
import type { Locale, Shoe } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'
import { dictionaries, formatMessage } from './dictionary.ts'
import type { Dictionary } from './dictionary.ts'

export interface I18n {
  locale: Locale
  t: Dictionary
  format: typeof formatMessage
  /** 올해가 아니면 연도를 붙인다. */
  dateTime(ms: number): string
  time(ms: number): string
  /** 초가 없는 시각 */
  clock(ms: number): string
  /** 이름을 짓지 않은 슈는 시작 시각으로 부른다. */
  shoeName(shoe: Pick<Shoe, 'title' | 'startedAt'>): string
}

const SHORT = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const

/** Intl.DateTimeFormat은 만들기가 비싸므로 언어마다 한 번만 만들어 같이 쓴다. */
const formatters = new Map<Locale, { thisYear: Intl.DateTimeFormat; otherYear: Intl.DateTimeFormat; time: Intl.DateTimeFormat; clock: Intl.DateTimeFormat }>()
function formattersOf(locale: Locale) {
  let found = formatters.get(locale)
  if (!found) {
    found = {
      thisYear: new Intl.DateTimeFormat(locale, SHORT),
      otherYear: new Intl.DateTimeFormat(locale, { year: 'numeric', ...SHORT }),
      time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
      clock: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    }
    formatters.set(locale, found)
  }
  return found
}

export function createI18n(locale: Locale): I18n {
  const t = dictionaries[locale]
  const { thisYear, otherYear, time, clock } = formattersOf(locale)
  const dateTime = (ms: number) => (new Date(ms).getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(ms)
  return {
    locale,
    t,
    format: formatMessage,
    dateTime,
    time: (ms) => time.format(ms),
    clock: (ms) => clock.format(ms),
    shoeName: (shoe) => shoe.title || formatMessage(t.common.shoeTitle, { date: dateTime(shoe.startedAt) }),
  }
}

export function useI18n(): I18n {
  const { locale } = useSettings()
  return useMemo(() => createI18n(locale), [locale])
}
