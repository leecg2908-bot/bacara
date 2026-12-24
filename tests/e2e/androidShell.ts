// 안드로이드 앱의 코틀린 쪽 대신 답한다. 권한, 창의 자리, 장면 전달만 가짜이고 판독과 기록은 앱이 하는 그대로다.
// 코틀린 쪽은 apps/android의 시험과 에뮬레이터로 확인한다 (docs/validation/android-devices.md).
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { drawPanel, placeInScreen, roundsOf } from '@scoreboard/vision/testing'

const [profile] = SCREEN_PROFILES
const PHONE = { width: 360, height: 740 }
const WINDOW = { width: 320, height: 240 }
/** 공유한 화면의 화소. 실제 휴대폰보다 작지만 로드 판은 같은 크기로 들어간다. */
const SCREEN = { width: 720, height: 1280 }
const PANEL_AT = { x: 40, y: 800 }
/** 떠 있는 창이 화면에서 차지하는 자리: 왼쪽 위 구석, 그리고 로드 판을 덮은 자리 */
const AWAY = [0, 0, 640, 480]
const OVER_BOARD = [40, 760, 640, 480]

/** 로드 판이 없는 화면. 라이브 앱이 아직 뜨지 않았다. */
const NOTHING = Buffer.alloc(SCREEN.width * SCREEN.height * 4, 90)

export type AndroidShell = Awaited<ReturnType<typeof androidShell>>

/** page.goto()보다 먼저 부른다. */
export async function androidShell(page: Page) {
  const native = {
    isFront: true,
    canOverlay: true,
    answer: 'share' as 'share' | 'cancel',
    saving: 'save' as 'save' | 'cancel' | 'fail',
    wasCut: false,
    pixels: NOTHING,
    window: AWAY,
    calls: [] as { method: string; options: Record<string, unknown> }[],
  }
  const tell = (event: 'surface' | 'ended', value: object) =>
    page.evaluate(([name, given]) => (window as unknown as { tellApp(event: string, value: object): void }).tellApp(name, given), [event, value] as const)
  const surface = () => ({ isFloating: !native.isFront, canOverlay: native.canOverlay })
  /** 앱이 뒤로 가면 같은 웹 화면이 떠 있는 창의 크기로 줄어든다. */
  const move = async (isFront: boolean) => {
    native.isFront = isFront
    await page.setViewportSize(isFront ? PHONE : WINDOW)
    await tell('surface', surface())
  }
  const soon = (work: () => Promise<void>) => void setTimeout(() => void work().catch(() => {}), 0)

  await page.exposeFunction('askNative', (method: string, options: Record<string, unknown>) => {
    if (method !== 'status') native.calls.push({ method, options })
    switch (method) {
      case 'status':
        return { value: { ...surface(), name: '바카라 스코어보드', wasCut: native.wasCut } }
      case 'start':
        return native.answer === 'share' ? { value: { id: 1 } } : { code: 'cancelled' }
      case 'saveFile':
        return native.saving === 'save' ? {} : { code: native.saving === 'cancel' ? 'cancelled' : 'failed' }
      case 'leave':
        soon(() => move(false))
        return {}
      case 'openApp':
        soon(() => move(true))
        return {}
      case 'moveWindow':
        native.window = AWAY
        return {}
      default:
        return {}
    }
  })
  await page.addInitScript(() => {
    const listeners: Record<string, ((value: object) => void)[]> = {}
    const ask = (window as unknown as { askNative(method: string, options: object): Promise<{ value?: unknown; code?: string }> }).askNative
    Object.assign(window, {
      tellApp: (event: string, value: object) => listeners[event]?.forEach((listener) => listener(value)),
      Capacitor: {
        async nativePromise(_plugin: string, method: string, options: object = {}) {
          const { value, code } = await ask(method, options)
          if (code) throw Object.assign(new Error(code), { code })
          return value
        },
        addListener: (_plugin: string, event: string, listener: (value: object) => void) => void (listeners[event] ??= []).push(listener),
      },
    })
  })
  // 앱은 화면의 일부만 달라고 하면 그 부분만 잘라 보낸다. 앱이 앞에 있으면 화소 없이 다 가렸다고만 알린다.
  await page.context().route('**/_screen/frame*', (route) => {
    const { width, height } = SCREEN
    const wanted = new URL(route.request().url()).searchParams.get('area')?.split(',').map(Number)
    const [x = 0, y = 0, across = 1, down = 1] = native.isFront ? [] : (wanted ?? [])
    const [left, top] = [Math.max(0, Math.floor(x * width)), Math.max(0, Math.floor(y * height))]
    const [right, bottom] = [Math.min(width, Math.ceil((x + across) * width)), Math.min(height, Math.ceil((y + down) * height))]
    const rows = Array.from({ length: bottom - top }, (_, row) => native.pixels.subarray(((top + row) * width + left) * 4, ((top + row) * width + right) * 4))
    return route.fulfill({
      status: 200,
      headers: {
        'x-size': `${width},${height}`,
        'x-area': [left, top, right - left, bottom - top].join(),
        'x-cover': (native.isFront ? [0, 0, width, height] : native.window).join(),
      },
      body: native.isFront ? Buffer.alloc(0) : Buffer.concat(rows),
    })
  })

  return {
    calls: native.calls,
    /** 'BPT'처럼 적은 판까지 나온 로드 판을 라이브 앱에 보인다. */
    show(code: string) {
      if (!profile) throw new Error('화면 프로필이 없습니다.')
      native.pixels = Buffer.from(placeInScreen(drawPanel(roundsOf(code), profile), SCREEN, PANEL_AT).frame.data)
    },
    coverBoard: () => void (native.window = OVER_BOARD),
    /** 안드로이드 설정에서 "다른 앱 위에 표시"를 켜거나 끄고 앱으로 돌아온다. */
    async allowOverlay(allowed: boolean) {
      native.canOverlay = allowed
      await tell('surface', surface())
    },
    answerNext: (answer: 'share' | 'cancel') => void (native.answer = answer),
    saveNext: (saving: 'save' | 'cancel' | 'fail') => void (native.saving = saving),
    /** 자동 기록 중에 앱이 꺼진 뒤다. 앱을 열기 전에 부른다. */
    cutBefore: () => void (native.wasCut = true),
    /** 휴대폰을 잠그거나 알림에서 끝내 캡처가 끝났다. 앱은 다시 앞에 있다. */
    async endCapture(reason: 'locked' | 'system') {
      await tell('ended', { reason })
      await move(true)
    },
  }
}

/** 앱 화면을 덮은 떠 있는 창 */
export const floatWindow = (page: Page) => page.getByRole('dialog', { name: '떠 있는 창' })

/** 화면 연결에서 화면을 고르고 라이브 앱으로 간다. 라이브 앱에는 code까지 나와 있다. */
export async function goLive(page: Page, android: AndroidShell, code: string) {
  await page.getByRole('button', { name: '화면 선택', exact: true }).click()
  await expect(page.getByRole('heading', { name: '라이브 앱으로 이동해 주세요' })).toBeVisible()
  android.show(code)
  await page.getByRole('button', { name: '라이브 앱으로 이동', exact: true }).click()
  await expect(floatWindow(page)).toBeVisible()
}
