/** 누른 버튼이 함께 사라져 초점을 잃었으면 본문으로 옮긴다. 키보드로 쓸 때 맨 위부터 다시 시작하지 않게 한다. */
export function keepFocus(): void {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) document.getElementById('content')?.focus({ preventScroll: true })
  })
}
