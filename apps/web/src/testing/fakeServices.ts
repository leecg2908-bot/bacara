// 화면 테스트와 데모에서 쓰는 가짜 데이터 계층. 저장하지 않고 메모리에만 둔다.
import { applyLedger, createLedger, planImport } from '@scoreboard/core'
import type { DeviceStatus, LedgerCommand, Round, Settings, Shoe, SyncStatus } from '@scoreboard/core'
import { dictionaries } from '../i18n/dictionary.ts'
import type { AccountState, AndroidApp, Readable, Recorder, RecorderSnapshot, Services } from '../state/types.ts'
import { fakeCapture, type FakeCaptureOptions } from './fakeCapture.ts'

export function store<T>(initial: T): Readable<T> & { set(value: T): void } {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(value) {
      current = value
      listeners.forEach((listener) => listener())
    },
  }
}

const WINNERS: Record<string, Round['winner']> = { B: 'banker', P: 'player', T: 'tie' }

/** 'BPT'를 판 목록으로 바꾼다. 소문자 b, p를 결과 뒤에 붙이면 페어다. */
export function roundsOf(text: string, startedAt = Date.UTC(2026, 11, 23, 5)): Round[] {
  return [...text.matchAll(/([BPT])([bp]*)/g)].map(([, winner = 'T', pairs = ''], index) => ({
    id: `round-${index + 1}`,
    winner: WINNERS[winner] ?? 'tie',
    bankerPair: pairs.includes('b'),
    playerPair: pairs.includes('p'),
    source: 'manual',
    recordedAt: startedAt + index * 40_000,
  }))
}

export function shoeOf(text: string, patch: Partial<Shoe> = {}): Shoe {
  const startedAt = patch.startedAt ?? Date.UTC(2026, 11, 23, 5)
  return {
    id: '00000000-0000-4000-8000-000000000001',
    title: '',
    status: 'active',
    rounds: roundsOf(text, startedAt),
    startedAt,
    updatedAt: startedAt,
    revision: 0,
    schemaVersion: 1,
    ...patch,
  }
}

export const defaultSettings: Settings = {
  locale: 'ko',
  markStyle: 'latin',
  haptics: true,
  leftHanded: false,
  shortcutsEnabled: true,
  holdSound: false,
  onboardingAcceptedAt: 1,
}

const defaultDevice: DeviceStatus = {
  saveState: 'saved',
  isWriter: true,
  isOnline: true,
  canCapture: true,
  canFloat: true,
  platform: 'desktop-web',
}

/** 화면을 그릴 때 쓰는 앱의 상태. 넣으면 안드로이드 앱으로 그린다. */
export interface FakeAndroid {
  name?: string
  isFloating?: boolean
  canOverlay?: boolean
}

interface FakeOptions extends FakeCaptureOptions {
  android?: FakeAndroid
  shoes?: Shoe[]
  settings?: Partial<Settings>
  device?: Partial<DeviceStatus>
  recorder?: Partial<RecorderSnapshot>
  account?: AccountState
  sync?: SyncStatus
}

export function fakeServices(options: FakeOptions = {}) {
  let shoes = [...(options.shoes ?? [])]
  let sequence = 0
  const active = () => shoes.find((shoe) => shoe.status === 'active' && shoe.deletedAt === undefined) ?? null
  const shoeListeners = new Set<() => void>()
  const settings = store<Settings>({ ...defaultSettings, ...options.settings })
  const device = store<DeviceStatus>({ ...defaultDevice, ...(options.android && { platform: 'android' }), ...options.device })
  const isFloating = store(options.android?.isFloating ?? false)
  const canOverlay = store(options.android?.canOverlay ?? true)
  const android: AndroidApp | null = options.android
    ? {
        name: options.android.name ?? dictionaries[settings.getSnapshot().locale].common.appName,
        isFloating,
        canOverlay,
        allowOverlay: () => canOverlay.set(true),
        leave: () => isFloating.set(true),
        openApp: () => isFloating.set(false),
        closeWindow: () => isFloating.set(false),
        moveWindow: () => {},
        saveFile: async () => 'saved',
      }
    : null
  const account = store<AccountState>(options.account ?? { status: 'signed-out' })
  const syncStatus = store<SyncStatus>(options.sync ?? { state: options.account?.status === 'signed-in' ? 'idle' : 'off', pendingCount: 0 })
  const screen = fakeCapture(options, store)
  let ledger = createLedger(active()?.rounds)
  const recorder = store<RecorderSnapshot>({ status: 'ready', shoe: active(), canUndo: false, ...options.recorder })

  const changed = () => shoeListeners.forEach((listener) => listener())
  const patch = (id: string, value: Partial<Shoe>) => {
    shoes = shoes.map((shoe) => (shoe.id === id ? { ...shoe, ...value } : shoe))
    if (recorder.getSnapshot().shoe?.id === id) sync()
    changed()
  }
  function sync() {
    recorder.set({ status: 'ready', shoe: active(), canUndo: ledger.history.length > 0 })
  }
  const newId = () => `00000000-0000-4000-8000-${String(++sequence + 1000).padStart(12, '0')}`

  const dispatch = (command: LedgerCommand) => {
    if (!device.getSnapshot().isWriter) return { reason: 'not-writer' } as const
    let shoe = active()
    if (!shoe) {
      shoe = shoeOf('', { id: newId(), startedAt: Date.now() })
      shoes = [shoe, ...shoes]
      ledger = createLedger()
    }
    const result = applyLedger(ledger, command)
    if (!result.ok) return result.error
    ledger = result.state
    patch(shoe.id, { rounds: [...ledger.rounds] })
    sync()
    return null
  }
  const round = (input: Pick<Round, 'winner' | 'playerPair' | 'bankerPair' | 'cards'>, source: Round['source'] = 'manual'): Round => ({
    ...input,
    id: newId(),
    source,
    recordedAt: Date.now(),
  })
  const activate = (id: string) => {
    shoes = shoes.map((shoe) => ({ ...shoe, status: shoe.id === id ? 'active' : 'closed' }))
    ledger = createLedger(active()?.rounds)
    sync()
    changed()
  }

  const fakeRecorder: Recorder = {
    getSnapshot: recorder.getSnapshot,
    subscribe: recorder.subscribe,
    dispatch,
    record: (input, source) => dispatch({ type: 'append', rounds: [round(input, source)] }),
    insertBefore: (beforeId, input) => dispatch({ type: 'insert', beforeId, round: round(input) }),
    async startNewShoe() {
      const previous = active()
      if (!previous || previous.rounds.length === 0) return { undo: async () => {} }
      const next = shoeOf('', { id: newId(), startedAt: Date.now() })
      shoes = [next, ...shoes]
      activate(next.id)
      return {
        undo: async () => {
          shoes = shoes.filter((shoe) => shoe.id !== next.id)
          activate(previous.id)
        },
      }
    },
    async openShoe(id) {
      if (!shoes.some((shoe) => shoe.id === id)) return false
      activate(id)
      return true
    },
    async retrySave() {
      device.set({ ...device.getSnapshot(), saveState: 'saved' })
    },
  }

  const services: Services = {
    ...screen.services,
    android,
    settings: { getSnapshot: settings.getSnapshot, subscribe: settings.subscribe, update: async (value) => settings.set({ ...settings.getSnapshot(), ...value }) },
    device: {
      getSnapshot: device.getSnapshot,
      subscribe: device.subscribe,
      claimWriter: async () => device.set({ ...device.getSnapshot(), isWriter: true }),
    },
    recorder: fakeRecorder,
    account: {
      getSnapshot: account.getSnapshot,
      subscribe: account.subscribe,
      refresh: async () => {},
      requestCode: async () => ({ expiresAt: Date.now() + 600_000 }),
      verify: async (email) => {
        account.set({ status: 'signed-in', email })
        syncStatus.set({ state: 'idle', pendingCount: 0 })
      },
      logout: async () => account.set({ status: 'signed-out' }),
      remove: async () => account.set({ status: 'signed-out' }),
    },
    sync: { getSnapshot: syncStatus.getSnapshot, subscribe: syncStatus.subscribe, syncNow: async () => {} },
    shoes: {
      list: async () => shoes.filter((shoe) => shoe.deletedAt === undefined).sort((a, b) => b.startedAt - a.startedAt),
      get: async (id) => shoes.find((shoe) => shoe.id === id),
      getActive: async () => active() ?? undefined,
      create: async () => {
        const shoe = shoeOf('', { id: newId(), startedAt: Date.now() })
        shoes = [shoe, ...shoes]
        activate(shoe.id)
        return shoe
      },
      save: async (shoe) => {
        patch(shoe.id, shoe)
        return shoe
      },
      close: async (id) => patch(id, { status: 'closed' }),
      reopen: async (id) => {
        activate(id)
        return active() ?? undefined
      },
      rename: async (id, title) => {
        if (!shoes.some((shoe) => shoe.id === id)) throw new Error('shoe is not stored')
        patch(id, { title: title.trim() })
      },
      hide: async (id) => {
        if (!shoes.some((shoe) => shoe.id === id)) throw new Error('shoe is not stored')
        patch(id, { deletedAt: Date.now() })
      },
      restore: async ({ id }) => {
        shoes = shoes.map((shoe) => {
          if (shoe.id !== id) return shoe
          const visible = { ...shoe }
          delete visible.deletedAt
          return visible
        })
        sync()
        changed()
      },
      purge: async (id) => {
        shoes = shoes.filter((shoe) => shoe.id !== id)
        changed()
      },
      purgeExpired: async () => {},
      importShoes: async (backup) => {
        const added = planImport(shoes, backup).filter(({ action }) => action !== 'same')
        shoes = [...shoes, ...added.map(({ shoe, action }): Shoe => ({ ...shoe, status: 'closed', ...(action === 'copy' && { id: newId(), conflictOf: shoe.id }) }))]
        changed()
        return added.length
      },
      subscribe: (listener) => {
        shoeListeners.add(listener)
        return () => shoeListeners.delete(listener)
      },
    },
    clearDevice: async () => {
      shoes = []
      ledger = createLedger()
      sync()
      changed()
    },
  }
  return { services, device, settings, sync: syncStatus, screen, currentShoes: () => shoes }
}
