import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parse } from 'yaml'
import type { Calibration, CaptureSession, ScreenProfile } from './types.ts'

const specPath = join(import.meta.dirname, '../../../specs/domain/resources.yaml')
const { resources } = parse(readFileSync(specPath, 'utf8')) as {
  resources: Record<string, { fields: Record<string, unknown> }>
}

type Keys<T> = Record<keyof Required<T>, true>

const session = {
  state: true,
  holdReason: true,
  lostReason: true,
  profileId: true,
  preview: true,
  sourceSize: true,
  region: true,
  isHandPlaced: true,
  isBlack: true,
  isCovered: true,
  board: true,
  candidates: true,
  problem: true,
    tiePlan: true,
  minConfidence: true,
  diff: true,
  shouldRealign: true,
  relation: true,
  lastSeenAt: true,
  isLastTyped: true,
} satisfies Keys<CaptureSession>

const calibration = {
  id: true,
  profileId: true,
  region: true,
  sourceSize: true,
  savedAt: true,
} satisfies Keys<Calibration>

const profile = {
  id: true,
  name: true,
  version: true,
  readTarget: true,
  panelSize: true,
  columns: true,
  derivedColumns: true,
  scrollUnit: true,
  tailRule: true,
  parts: true,
  anchors: true,
  palette: true,
  countAreas: true,
  digits: true,
  askMarks: true,
  pairMarks: true,
  status: true,
  enabled: true,
} satisfies Keys<ScreenProfile>

const fieldsOf = (name: string) => Object.keys(resources[name]?.fields ?? {}).sort()

test('자동 인식 세션의 필드가 명세와 같다', () => {
  expect(Object.keys(session).sort()).toEqual(fieldsOf('capture_session'))
})

test('저장된 화면 영역의 필드가 명세와 같다', () => {
  expect(Object.keys(calibration).sort()).toEqual(fieldsOf('calibrations'))
})

// 명세에는 화면이 쓰는 값만 있다. 색 기준 같은 판독용 값은 타입에만 있다.
test('화면 프로필이 명세의 필드를 모두 가진다', () => {
  expect(fieldsOf('screen_profiles').length).toBeGreaterThan(0)
  expect(Object.keys(profile)).toEqual(expect.arrayContaining(fieldsOf('screen_profiles')))
})
