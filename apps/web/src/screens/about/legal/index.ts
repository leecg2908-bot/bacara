import type { Locale } from '@scoreboard/core'
import { features } from '../../../features.ts'
import { createEnLegal } from './en.ts'
import { createKoLegal } from './ko.ts'
import type { LegalDocuments } from './types.ts'
import { createZhHansLegal } from './zhHans.ts'

export type { LegalDocuments, LegalSection, LegalText } from './types.ts'

export function legalFor(options: { capture: boolean }): Record<Locale, LegalDocuments> {
  return {
    ko: createKoLegal(options),
    en: createEnLegal(options),
    'zh-Hans': createZhHansLegal(options),
  }
}

export const LEGAL: Record<Locale, LegalDocuments> = legalFor({ capture: features.capture })
