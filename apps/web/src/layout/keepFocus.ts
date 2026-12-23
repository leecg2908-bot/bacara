/** 누른 버튼이 사라지거나 막혀 초점을 잃었으면 본문에 둔다. 키보드로 쓸 때 맨 위부터 다시 시작하지 않게 한다. */
export function keepFocus(): void {
  if (document.activeElement === document.body) document.getElementById('content')?.focus({ preventScroll: true })
}
