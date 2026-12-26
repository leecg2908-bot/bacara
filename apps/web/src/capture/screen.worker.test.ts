import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromWorker, ToWorker } from './protocol.ts'

/** 이 시간 안에는 앱이 알리는 끝난 이유가 온다. */
const NOTICE_MS = 1000

interface Scope {
  onmessage: ((event: { data: ToWorker }) => void) | null
  postMessage: (message: FromWorker) => void
}

let scope: Scope
let sent: FromWorker[]

beforeEach(async () => {
  vi.useFakeTimers()
  sent = []
  scope = { onmessage: null, postMessage: (message) => void sent.push(message) }
  vi.stubGlobal('self', scope)
  vi.stubGlobal('OffscreenCanvas', class { getContext = () => null })
  vi.resetModules()
  await import('./screen.worker.ts')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('안드로이드 앱의 장면을 받는 Worker', () => {
  const start = () => scope.onmessage?.({ data: { type: 'native', preview: new OffscreenCanvas(1, 1) } })

  it('캡처가 끝났으면(410) 앱이 끝난 이유를 알릴 시간을 둔 뒤에 한 번만 끝났다고 알리고 더 묻지 않는다', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 410 }))
    vi.stubGlobal('fetch', fetch)
    start()
    await vi.advanceTimersByTimeAsync(NOTICE_MS)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent).toEqual([{ type: 'ended' }])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('새 장면이 없으면(204) 0.5초마다 다시 묻고, 요청이 실패하면 오류로 끝낸다', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    start()
    await vi.advanceTimersByTimeAsync(1100)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(sent).toEqual([])
    fetch.mockRejectedValue(new TypeError('Failed to fetch'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent).toEqual([{ type: 'error' }])
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
