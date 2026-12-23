import type { Locale } from '@scoreboard/core'
import { en } from './en.ts'
import { ko } from './ko.ts'
import type { LegalDocuments } from './types.ts'
import { zhHans } from './zhHans.ts'

export type { LegalDocuments, LegalSection, LegalText } from './types.ts'

export const LEGAL: Record<Locale, LegalDocuments> = { ko, en, 'zh-Hans': zhHans }
