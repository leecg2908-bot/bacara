import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parse } from 'yaml'
import type {
  Account,
  AskRoad,
  DeviceStatus,
  LoginRequest,
  Roads,
  Round,
  Settings,
  Shoe,
  ShoeStats,
  SyncStatus,
} from './types.ts'

const specPath = join(import.meta.dirname, '../../../specs/domain/resources.yaml')
const { resources } = parse(readFileSync(specPath, 'utf8')) as {
  resources: Record<string, { fields: Record<string, unknown> }>
}

// Record<keyof Required<T>, true>라서 타입에 없는 이름을 쓰거나 빠뜨리면 타입 검사가 실패한다.
type Keys<T> = Record<keyof Required<T>, true>

const contracts: Record<string, Record<string, true>> = {
  shoes: {
    id: true,
    title: true,
    status: true,
    rounds: true,
    startedAt: true,
    updatedAt: true,
    revision: true,
    schemaVersion: true,
    deletedAt: true,
    conflictOf: true,
  } satisfies Keys<Shoe>,
  rounds: {
    id: true,
    winner: true,
    playerPair: true,
    bankerPair: true,
    cards: true,
    source: true,
    recordedAt: true,
  } satisfies Keys<Round>,
  roads: { beadPlate: true, bigRoad: true, eye: true, small: true, cockroach: true } satisfies Keys<Roads>,
  ask_road: { banker: true, player: true, previewCells: true } satisfies Keys<AskRoad>,
  shoe_stats: {
    roundCount: true,
    bankerCount: true,
    playerCount: true,
    tieCount: true,
    bankerPairCount: true,
    playerPairCount: true,
    recentRounds: true,
  } satisfies Keys<ShoeStats>,
  settings: {
    locale: true,
    markStyle: true,
    haptics: true,
    leftHanded: true,
    shortcutsEnabled: true,
    holdSound: true,
    onboardingAcceptedAt: true,
  } satisfies Keys<Settings>,
  device_status: {
    saveState: true,
    isWriter: true,
    isOnline: true,
    canCapture: true,
    canFloat: true,
    platform: true,
  } satisfies Keys<DeviceStatus>,
  sync_status: { state: true, lastSyncedAt: true, pendingCount: true } satisfies Keys<SyncStatus>,
  login: { email: true, code: true, attemptsRemaining: true, expiresAt: true } satisfies Keys<LoginRequest>,
  account: { id: true, email: true, locale: true, plan: true } satisfies Keys<Account>,
}

// packages/vision/src/types.test.ts에서 확인한다.
const visionResources = ['capture_session', 'screen_profiles', 'calibrations']

test('명세의 모든 리소스를 어느 한쪽에서 확인한다', () => {
  expect([...Object.keys(contracts), ...visionResources].sort()).toEqual(Object.keys(resources).sort())
})

test.each(Object.keys(contracts))('%s의 필드가 명세와 같다', (name) => {
  expect(Object.keys(contracts[name] ?? {}).sort()).toEqual(Object.keys(resources[name]?.fields ?? {}).sort())
})
