import { createContext, use, useSyncExternalStore } from 'react'
import type { DeviceStatus, Settings, SyncStatus } from '@scoreboard/core'
import type { CaptureSession } from '@scoreboard/vision'
import type { AccountState, Readable, RecorderSnapshot, Services } from '../state/types.ts'

export const ServicesContext = createContext<Services | null>(null)

export function useServices(): Services {
  const services = use(ServicesContext)
  if (!services) throw new Error('ServicesContext가 없습니다.')
  return services
}

export function useReadable<T>(source: Readable<T>): T {
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

export const useSettings = (): Settings => useReadable(useServices().settings)
export const useDevice = (): DeviceStatus => useReadable(useServices().device)
export const useAccount = (): AccountState => useReadable(useServices().account)
export const useSync = (): SyncStatus => useReadable(useServices().sync)
export const useRecorder = (): RecorderSnapshot => useReadable(useServices().recorder)
export const useCapture = (): CaptureSession<MediaStream> => useReadable(useServices().capture)
