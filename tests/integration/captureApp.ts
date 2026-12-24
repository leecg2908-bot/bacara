// 화면 공유만 가짜로 두고 실제 데이터 계층과 앱 전체를 연다. 자동 인식을 쓰는 연결점 검증이 함께 쓴다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { afterEach, beforeEach, expect } from 'vitest'
import { parse } from 'yaml'
import { App } from '../../apps/web/src/App.tsx'
import { ServicesContext } from '../../apps/web/src/app/ServicesContext.ts'
import { boardOf, createFakeScreen } from '../../apps/web/src/capture/testing/fakeScreen.ts'
import { features } from '../../apps/web/src/features.ts'
import { createServices } from '../../apps/web/src/state/createServices.ts'
import { createFakeChannels, createFakeLocks } from '../../apps/web/src/state/testing/fakes.ts'
import { fakeServices, type FakeAndroid } from '../../apps/web/src/testing/fakeServices.ts'
import { toCode, winnersOf } from '../../packages/vision/src/testing/index.ts'

const running: { dispose(): void }[] = []

export function useCaptureApp() {
  beforeEach(() => {
    Object.assign(features, { capture: true })
    // jsdom에는 이 둘이 없다.
    window.scrollTo = () => {}
    window.focus = () => {}
  })
  afterEach(() => {
    cleanup()
    for (const services of running.splice(0)) services.dispose()
    window.history.replaceState(null, '', '/')
  })
}

/** mine은 연결하기 전에 손으로 입력해 둔 판 */
export async function openApp(path: string, { mine = '', canCapture = true, android }: { mine?: string; canCapture?: boolean; android?: FakeAndroid } = {}) {
  const shared = createFakeScreen()
  const services = await createServices({
    dbName: 'verify-capture',
    indexedDB: new IDBFactory(),
    detectLocale: () => 'ko',
    locks: createFakeLocks(),
    createChannel: createFakeChannels(),
    fetch: async () => new Response('{}', { status: 503 }),
    env: {
      navigator: { onLine: true, userAgent: 'x', mediaDevices: canCapture ? { getDisplayMedia: () => {} } : undefined },
      documentPictureInPicture: {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    openScreen: shared.open,
    createAndroidApp: android && (async () => ({ ...fakeServices({ android }).services.android!, openScreen: shared.open })),
  })
  running.push(services)
  await services.settings.update({ onboardingAcceptedAt: 1 })
  for (const winner of winnersOf(mine)) services.recorder.record({ winner, playerPair: false, bankerPair: false })
  window.history.replaceState(null, '', path)
  render(createElement(ServicesContext, { value: services }, createElement(App)))
  return {
    services,
    shared,
    user: userEvent.setup(),
    recorded: () => toCode((services.recorder.getSnapshot().shoe?.rounds ?? []).map((round) => round.winner)),
    /** 같은 화면을 이어서 읽는다. 안정됐다고 볼 만큼 넉넉히 보여 준다. */
    async frames(code: string, count = 4) {
      for (let index = 0; index < count; index += 1) {
        await act(async () => shared.frame(boardOf(code)))
      }
    },
  }
}

export type CaptureApp = Awaited<ReturnType<typeof openApp>>

/** 화면을 거치지 않고 code까지 나온 화면을 연결해 자동 기록을 시작한다. */
export async function startRecording({ services, frames }: CaptureApp, code: string) {
  await act(async () => void (await services.capture.selectScreen(services.profiles.getSnapshot()[0]!.id)))
  await frames(code)
  await act(async () => services.capture.confirmRegion())
  await frames(code)
  await act(async () => {
    const [winners] = services.capture.getSnapshot().candidates
    expect(await services.capture.confirmBoard(winners!, 'continue')).toBeNull()
  })
}

const yaml = <T>(path: string) => parse(readFileSync(join(import.meta.dirname, '../..', path), 'utf8')) as T

/** 화면이 필요하다고 적은 필드. 리소스 정의에도 모두 있는지 확인한다. */
export function neededBy(screen: string) {
  const spec = yaml<{ data_requirements: { resource: string; needs: string[] }[] }>(`specs/screens/${screen}.yaml`)
  const { resources } = yaml<{ resources: Record<string, { fields: Record<string, unknown> }> }>('specs/domain/resources.yaml')
  return (resource: string): string[] => {
    const needs = spec.data_requirements.find((item) => item.resource === resource)?.needs ?? []
    expect(needs.length, resource).toBeGreaterThan(0)
    expect(Object.keys(resources[resource]!.fields), resource).toEqual(expect.arrayContaining(needs))
    return needs
  }
}
