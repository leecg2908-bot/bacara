import type { Locale } from '@scoreboard/core'
import { about } from './messages/about.ts'
import { account } from './messages/account.ts'
import { android } from './messages/android.ts'
import { auto } from './messages/auto.ts'
import { board } from './messages/board.ts'
import { capture } from './messages/capture.ts'
import { common } from './messages/common.ts'
import { floating } from './messages/floating.ts'
import { prediction } from './messages/prediction.ts'
import { settings } from './messages/settings.ts'
import { shoes } from './messages/shoes.ts'

const build = (locale: Locale) => ({
  common: common[locale],
  board: board[locale],
  shoes: shoes[locale],
  settings: settings[locale],
  about: about[locale],
  account: account[locale],
  auto: auto[locale],
  capture: capture[locale],
  floating: floating[locale],
  android: android[locale],
  prediction: prediction[locale],
})

export type Dictionary = ReturnType<typeof build>

export const dictionaries: Record<Locale, Dictionary> = { ko: build('ko'), en: build('en'), 'zh-Hans': build('zh-Hans') }

export function formatMessage(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder))
}
