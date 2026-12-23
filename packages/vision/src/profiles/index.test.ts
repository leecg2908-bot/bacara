import { expect, test } from 'vitest'
import type { ScreenProfile } from '../types.ts'
import { SCREEN_PROFILES } from './index.ts'

/** 정식 지원으로 바꾸기 전에 확인해야 하는데 빠진 것 (TRD 6.2) */
const missingFrom = ({ parts, tailRule }: ScreenProfile) => [
  ...(['main', 'counts', 'eye', 'small', 'cockroach'] as const).filter((name) => !parts[name]),
  ...(tailRule === 'unverified' ? ['tailRule'] : []),
]

test('정식 지원 프로필은 대로, 집계, 중국점 3개를 읽고 줄이 꺾이는 규칙을 확인했다', () => {
  const unready = SCREEN_PROFILES.filter(({ status }) => status === 'supported').map((profile) => [profile.id, missingFrom(profile)])
  expect(unready.filter(([, missing]) => missing?.length)).toEqual([])
})
