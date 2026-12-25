// 웹 ↔ 안드로이드 장면 전달 계약. screen-frame.txt의 골든 값을 안드로이드 FrameContractTest와 공유한다.
// E2E는 앱 쪽을, 코틀린 시험은 앱 자체 로직을 가짜로 두고 검증하므로, 이 골든이 둘 사이의 계약을 잇는다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cutNative, takeNative } from '../../apps/web/src/capture/nativePicture.ts'
import type { NativePicture } from '../../apps/web/src/capture/nativePicture.ts'

const golden = Object.fromEntries(
  readFileSync(join(import.meta.dirname, 'screen-frame.txt'), 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.startsWith('#'))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
)

/** 골든과 같은 화소 공식. 화소 (x,y)의 RGBA = (x*10+1, y*10+2, x+y, 255) */
const colorAt = (x: number, y: number) => [x * 10 + 1, y * 10 + 2, x + y, 255]

afterEach(() => vi.restoreAllMocks())

describe('장면 전달 계약 (웹 쪽)', () => {
  const respond = () => {
    const urls: string[] = []
    const body = Uint8Array.from(atob(golden['body-base64']!), (letter) => letter.charCodeAt(0))
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input))
      return new Response(body.slice().buffer, { status: 200, headers: { 'x-size': golden['x-size']!, 'x-area': golden['x-area']! } })
    })
    return urls
  }

  it('읽고 싶은 부분을 골든의 쿼리 문자열 그대로 보낸다', async () => {
    const urls = respond()
    await takeNative({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 })
    expect(urls).toEqual([`/_screen/frame?area=${golden['area-query']}`])
  })

  it('골든 응답의 머리말과 몸체를 화면 화소로 되읽는다', async () => {
    respond()
    const picture = (await takeNative(null)) as NativePicture
    const [, , areaWidth, areaHeight] = golden['x-area']!.split(',').map(Number)
    expect(picture).toMatchObject({ width: 8, height: 6, area: { x: 2, y: 3, width: areaWidth, height: areaHeight } })
    expect(picture.pixels).toHaveLength(areaWidth! * areaHeight! * 4)

    // cutNative가 area 부분을 원래 화면 좌표의 화소로 돌려준다: 줄 사이 여백 없는 RGBA 배치의 계약.
    const image = cutNative(picture, { x: 2, y: 3, width: 4, height: 3 }, 4)
    expect({ width: image.width, height: image.height }).toEqual({ width: 4, height: 3 })
    for (let y = 0; y < 3; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        expect([...image.data.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)], `${x},${y}`).toEqual(colorAt(x + 2, y + 3))
      }
    }
  })
})
