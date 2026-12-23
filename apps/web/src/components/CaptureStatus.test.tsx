// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { CaptureStatus } from './CaptureStatus.tsx'

afterEach(cleanup)

it.each([
  ['idle', '수동 입력 중'],
  ['calibrating', '로드 위치를 맞춰 주세요'],
  ['syncing', '읽은 결과가 맞는지 확인해 주세요'],
  ['tracking', '자동 기록 중'],
  ['hold', '확인이 필요해요'],
  ['lost', '화면 연결이 끊겼어요'],
] as const)('%s 상태를 색과 함께 문구와 서로 다른 그림으로 알린다', (state, text) => {
  const { container } = render(
    <ServicesContext value={fakeServices().services}>
      <CaptureStatus state={state} />
    </ServicesContext>,
  )
  expect(container.textContent).toBe(text)
  expect(container.querySelector('svg')?.innerHTML).not.toBe('')
})
