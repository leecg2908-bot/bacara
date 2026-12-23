import type { Locale } from '@scoreboard/core'

/** 한국어의 모양을 그대로 따르되 값은 아무 문자열이나 된다. */
export type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> }

/** 한국어를 기준으로 삼는다. 영어나 중국어에서 키가 빠지거나 남으면 타입 오류가 난다. */
export function defineMessages<const T>(messages: { ko: T; en: NoInfer<Shape<T>>; 'zh-Hans': NoInfer<Shape<T>> }): Record<Locale, Shape<T>> {
  // 값의 모양은 위 서명이 이미 확인했다. 리터럴 타입만 string으로 넓힌다.
  return messages as unknown as Record<Locale, Shape<T>>
}
