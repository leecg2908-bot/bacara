import { useMemo } from 'react'
import type { Locale, Shoe } from '@scoreboard/core'
import { useSettings } from '../app/ServicesContext.ts'
import { dictionaries, formatMessage } from './dictionary.ts'
import type { Dictionary } from './dictionary.ts'

export interface I18n {
  locale: Locale
  t: Dictionary
  format: typeof formatMessage
  dateTime(ms: number): string
  time(ms: number): string
  /** 초가 없는 시각 */
  clock(ms: number): string
  /** 이름을 짓지 않은 슈는 시작 시각으로 부른다. */
  shoeName(shoe: Pick<Shoe, 'title' | 'startedAt'>): string
}

export function createI18n(locale: Locale): I18n {
  const t = dictionaries[locale]
  const dateTime = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return {
    locale,
    t,
    format: formatMessage,
    dateTime: (ms) => dateTime.format(ms),
    time: (ms) => time.format(ms),
    clock: (ms) => clock.format(ms),
    shoeName: (shoe) => shoe.title || formatMessage(t.common.shoeTitle, { date: dateTime.format(shoe.startedAt) }),
  }
}

export function useI18n(): I18n {
  const { locale } = useSettings()
  return useMemo(() => createI18n(locale), [locale])
}
