// 화면 공유 대신 그린 로드 판을 보낸다. 화면 선택 창만 가짜이고 장면 받기, 판독, 대조는 앱이 하는 그대로다.
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { SCREEN_PROFILES } from '@scoreboard/vision'
import { drawPanel, roundsOf } from '@scoreboard/vision/testing'
import { button } from './helpers.ts'

const [profile] = SCREEN_PROFILES
const SIZE = { width: 1280, height: 720 }
/** 공유한 화면에서 로드 판이 놓인 자리 */
const PANEL_AT = { x: 320, y: 480 }

interface FakeShare {
  show(panel: { width: number; height: number; pixels: string } | null): void
  answer: 'share' | 'cancel'
  end(): void
}

export type SharedScreen = Awaited<ReturnType<typeof fakeScreenShare>>

/** page.goto()보다 먼저 부른다. 주소를 새로 열면 show()도 다시 불러야 한다. around는 로드 판 바깥의 색이다. */
export async function fakeScreenShare(page: Page, around = '#5a5a5a') {
  await page.addInitScript(
    ({ size, at, around }) => {
      const canvas = Object.assign(document.createElement('canvas'), size)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('캔버스를 만들 수 없습니다.')
      const tracks: MediaStreamTrack[] = []
      let picture: ImageData | null = null
      let beat = 0
      // 라이브 영상처럼 계속 바뀌는 부분이 있어야 장면이 이어진다. 그림이 없으면 캡처가 막힌 검은 화면이다.
      setInterval(() => {
        context.fillStyle = picture ? around : '#000'
        context.fillRect(0, 0, size.width, size.height)
        if (!picture) return
        context.putImageData(picture, at.x, at.y)
        context.fillStyle = `hsl(${(beat += 7) % 360} 40% 50%)`
        context.fillRect(20, 20, 200, 120)
      }, 50)
      const share: FakeShare = {
        answer: 'share',
        show(panel) {
          picture = panel && new ImageData(Uint8ClampedArray.from(atob(panel.pixels), (letter) => letter.charCodeAt(0)), panel.width, panel.height)
        },
        end() {
          for (const track of tracks.splice(0)) {
            track.stop()
            // 앱이 멈춘 것이 아니면 브라우저가 ended를 알린다. stop()만으로는 알리지 않는다.
            track.dispatchEvent(new Event('ended'))
          }
        },
      }
      Object.assign(window, { share })
      navigator.mediaDevices.getDisplayMedia = async () => {
        if (share.answer === 'cancel') throw new DOMException('Permission denied', 'NotAllowedError')
        const stream = canvas.captureStream(20)
        tracks.push(...stream.getVideoTracks())
        return stream
      }
    },
    { size: SIZE, at: PANEL_AT, around },
  )
  const tell = (name: keyof FakeShare, value: unknown) =>
    page.evaluate(
      ([key, given]) => {
        const { share } = window as unknown as { share: FakeShare }
        if (key === 'show') share.show(given as Parameters<FakeShare['show']>[0])
        else if (key === 'answer') share.answer = given as FakeShare['answer']
        else share.end()
      },
      [name, value] as const,
    )
  return {
    /** 'BPT'처럼 적은 판까지 나온 로드 판을 보여 준다. */
    show(code: string) {
      if (!profile) throw new Error('화면 프로필이 없습니다.')
      const { width, height, data } = drawPanel(roundsOf(code), profile)
      return tell('show', { width, height, pixels: Buffer.from(data).toString('base64') })
    },
    /** 캡처가 막힌 화면처럼 온통 검게 보낸다. */
    showBlack: () => tell('show', null),
    /** 다음 화면 선택 창에서 사용자가 취소한다. */
    cancelNext: () => tell('answer', 'cancel'),
    allowNext: () => tell('answer', 'share'),
    /** 브라우저의 "공유 중지"를 누른 것 */
    end: () => tell('end', null),
  }
}

/** 기록판에서 화면 연결을 열고 code까지 나온 화면을 고른다. */
export async function pickScreen(page: Page, screen: SharedScreen, code: string) {
  await button(page, '자동 인식 시작').click()
  await screen.show(code)
  await button(page, '화면 선택').click()
}

export async function checkResults(page: Page) {
  await button(page, '이 위치로 결과 확인').click()
  await expect(page.getByRole('heading', { name: '읽은 결과를 확인해 주세요' })).toBeVisible()
}

export const tracking = (page: Page) => expect(page.getByText('자동 기록 중', { exact: true })).toBeVisible()

/** 빈 기록판에 code까지 나온 화면을 연결하고 자동 기록을 시작한다. */
export async function startRecording(page: Page, screen: SharedScreen, code: string) {
  await pickScreen(page, screen, code)
  await checkResults(page)
  // 휴대폰에서는 앞 단계의 버튼과 자리가 같다. 바로 누르면 앱이 두 번 누른 것으로 보고 막는다.
  await page.waitForTimeout(600)
  await button(page, '자동 기록 시작').click()
  await tracking(page)
}
