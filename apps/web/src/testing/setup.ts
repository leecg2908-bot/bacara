// jsdom에는 dialog의 열기와 닫기가 없다. 초점과 배경 처리는 E2E에서 실제 브라우저로 확인한다.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
  }
}
