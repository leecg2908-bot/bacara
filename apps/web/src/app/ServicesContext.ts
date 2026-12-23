import { createContext, use, useSyncExternalStore } from 'react'
import type { DeviceStatus, Settings } from '@scoreboard/core'
import type { Readable, RecorderSnapshot, Services } from '../state/types.ts'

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
export const useRecorder = (): RecorderSnapshot => useReadable(useServices().recorder)
