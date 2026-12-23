import type { Settings, Winner } from '@scoreboard/core'

/** 표시 문자는 언어와 별개의 설정이라 번역 사전에 두지 않는다. */
export const MARK_LETTERS: Record<Settings['markStyle'], Record<Winner, string>> = {
  latin: { banker: 'B', player: 'P', tie: 'T' },
  hanzi: { banker: '庄', player: '闲', tie: '和' },
}
