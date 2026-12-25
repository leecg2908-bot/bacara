import { afterEach, describe, expect, it, vi } from 'vitest'
import { cutNative, takeNative, type NativePicture } from './nativePicture.ts'

afterEach(() => vi.unstubAllGlobals())

const answer = (status: number, headers: Record<string, string> = {}, bytes: number[] = []) =>
  vi.fn(async () => ({ status, headers: new Headers(headers), arrayBuffer: async () => new Uint8Array(bytes).buffer }))

describe('앱에 장면을 달라고 하기', () => {
  it('화면 전체나 필요한 부분을 비율로 말하고, 담긴 자리와 가린 자리를 읽는다', async () => {
    const fetch = answer(200, { 'x-size': '1080,2400', 'x-area': '0,1440,2,1', 'x-cover': '42,126,852,642' }, [1, 2, 3, 4, 5, 6, 7, 8])
    vi.stubGlobal('fetch', fetch)
    const picture = (await takeNative({ x: 0, y: 0.6, width: 1, height: 0.15 })) as NativePicture
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/_screen/frame?area=0,0.6,1,0.15')
    expect(picture).toMatchObject({ width: 1080, height: 2400, area: { x: 0, y: 1440, width: 2, height: 1 }, cover: { x: 42, y: 126, width: 852, height: 642 } })
    expect([...picture!.pixels!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    await takeNative(null)
    expect(fetch).toHaveBeenLastCalledWith('/_screen/frame')
  })

  it('새 장면이 없으면 null이다', async () => {
    for (const status of [204, 404, 500]) {
      vi.stubGlobal('fetch', answer(status))
      expect(await takeNative(null)).toBeNull()
    }
  })

  it('캡처가 끝났으면(410) gone이라고 알려 부르는 쪽이 폴링을 멈춘다', async () => {
    vi.stubGlobal('fetch', answer(410))
    expect(await takeNative(null)).toBe('gone')
  })

  it('앱이 화면을 다 가린 장면에는 화소가 없다', async () => {
    vi.stubGlobal('fetch', answer(200, { 'x-size': '10,20', 'x-area': '0,0,10,20', 'x-cover': '0,0,10,20' }))
    expect(await takeNative(null)).toMatchObject({ pixels: null, cover: { x: 0, y: 0, width: 10, height: 20 } })
  })
})

describe('받은 화소에서 잘라 내기', () => {
  /** 화소마다 [가로, 세로, 0, 255]를 담아 어디서 왔는지 알 수 있다. */
  const picture = (x: number, y: number, width: number, height: number): NativePicture => ({
    width: 100,
    height: 80,
    area: { x, y, width, height },
    pixels: Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) => [x + (Math.floor(index / 4) % width), y + Math.floor(index / 4 / width), 0, 255][index % 4]!),
    cover: null,
    close: () => {},
  })
  const places = ({ data, width }: { data: Uint8ClampedArray; width: number }) =>
    Array.from({ length: data.length / 4 }, (_, index) => ({ at: [index % width, Math.floor(index / width)], from: [data[index * 4], data[index * 4 + 1]] }))

  it('부분만 담긴 장면에서도 화면 전체의 자리로 자른다', () => {
    const cut = cutNative(picture(20, 30, 40, 20), { x: 25, y: 32, width: 6, height: 3 }, 6)
    expect([cut.width, cut.height]).toEqual([6, 3])
    for (const { at, from } of places(cut)) expect(from).toEqual([25 + at[0]!, 32 + at[1]!])
  })

  it('줄여서 자른다', () => {
    const cut = cutNative(picture(0, 0, 100, 80), { x: 0, y: 0, width: 100, height: 80 }, 50)
    expect([cut.width, cut.height]).toEqual([50, 40])
    for (const { at, from } of places(cut)) expect(from).toEqual([at[0]! * 2, at[1]! * 2])
  })

  it('잘라 낼 상자가 받은 영역의 가장자리를 조금 벗어나도 죽지 않고 가장자리 화소로 채운다', () => {
    const cut = cutNative(picture(20, 30, 10, 10), { x: 18, y: 29, width: 6, height: 4 }, 6)
    expect([cut.width, cut.height]).toEqual([6, 4])
    expect(places(cut)[0]?.from).toEqual([20, 30])
  })
})
