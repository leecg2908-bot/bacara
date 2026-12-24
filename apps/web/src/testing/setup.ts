import { configure } from '@testing-library/dom'

// 바쁜 컴퓨터에서는 늦게 불러오는 화면을 처음 여는 데 1초가 넘기도 한다.
configure({ asyncUtilTimeout: 5000 })

// jsdom에는 dialog의 열기와 닫기가 없다. 초점과 배경 처리는 E2E에서 실제 브라우저로 확인한다.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
  }
}
