// @vitest-environment jsdom
import type { Region } from '@scoreboard/vision'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import { ScreenView } from './ScreenView.tsx'
import { WHOLE } from './regionGeometry.ts'

afterEach(cleanup)

const stream = (id: string) => ({ id }) as MediaStream

function show(view: Region = WHOLE) {
  const fake = fakeServices({ capture: { state: 'calibrating', preview: stream('처음'), sourceSize: { width: 1280, height: 720 } } })
  const { unmount } = render(
    <ServicesContext value={fake.services}>
      <ScreenView view={view} label="공유한 화면">
        <button type="button">손잡이</button>
      </ScreenView>
    </ServicesContext>,
  )
  return { ...fake, unmount, video: screen.getByLabelText('공유한 화면') as HTMLVideoElement }
}

it('공유한 화면을 소리 없이 바로 보여 주고 그 위에 내용을 겹친다', () => {
  const { video } = show()
  expect(video.srcObject).toEqual({ id: '처음' })
  expect([video.muted, video.autoplay]).toEqual([true, true])
  expect(screen.getByRole('button', { name: '손잡이' })).toBeTruthy()
})

it('다른 화면을 고르면 바꾸고, 화면에서 빠지면 놓는다', () => {
  const { video, screen: capture, unmount } = show()
  act(() => capture.session.set({ ...capture.session.getSnapshot(), preview: stream('다음') }))
  expect(video.srcObject).toEqual({ id: '다음' })
  unmount()
  expect(video.srcObject).toBeNull()
})

it('보이는 부분만 상자에 차도록 화면을 키우고 옮긴다', () => {
  const { video } = show({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 })
  const { width, height, left, top } = video.style
  expect({ width, height, left, top }).toEqual({ width: '200%', height: '400%', left: '-50%', top: '-200%' })
})
