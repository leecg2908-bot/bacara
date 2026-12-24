// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ServicesContext } from '../app/ServicesContext.ts'
import { fakeServices } from '../testing/fakeServices.ts'
import { Dialog } from './Dialog.tsx'

afterEach(cleanup)

function open(onClose?: () => void) {
  render(
    <ServicesContext value={fakeServices().services}>
      <Dialog title="판 고치기" {...(onClose && { onClose })}>
        <p>내용</p>
      </Dialog>
    </ServicesContext>,
  )
  return screen.getByRole<HTMLDialogElement>('dialog', { name: '판 고치기' })
}
/** 브라우저가 앱에 묻지 않고 닫는다. 안드로이드 크롬에서 뒤로 가기를 두 번 누르면 이렇게 된다. */
const closeByBrowser = (dialog: HTMLDialogElement) =>
  act(() => {
    dialog.close()
    fireEvent(dialog, new Event('close'))
  })

it('바깥을 누르면 닫고, 안에서 누른 채 바깥에서 떼면 닫지 않는다', () => {
  const onClose = vi.fn()
  const dialog = open(onClose)
  // 안에서 눌러 바깥에서 떼면 브라우저는 둘을 함께 감싼 dialog에 click을 보낸다.
  fireEvent.pointerDown(screen.getByText('내용'))
  fireEvent.click(dialog)
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.pointerDown(dialog)
  fireEvent.click(dialog)
  expect(onClose).toHaveBeenCalledOnce()
})

it('닫을 수 없는 대화상자는 브라우저가 닫아도 다시 연다', () => {
  const dialog = open()
  closeByBrowser(dialog)
  expect(dialog.open).toBe(true)
})

it('닫을 수 있는 대화상자를 브라우저가 닫으면 닫은 것으로 알린다', () => {
  const onClose = vi.fn()
  closeByBrowser(open(onClose))
  expect(onClose).toHaveBeenCalledOnce()
})
