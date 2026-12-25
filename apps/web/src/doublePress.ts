/** 두 번 클릭으로 보는 간격. 운영체제의 기본값과 같다. */
const GAP_MS = 500
/** 손가락으로는 같은 곳을 눌러도 이만큼 어긋난다. */
const NEAR_PX = 40

/** 글자나 그림을 눌러도 실제로 눌리는 것 */
function controlOf(target: EventTarget | null): Element | null {
  const found = (target as Element | null)?.closest?.('a, button, input, select, textarea, label, summary, dialog') ?? null
  return (found as HTMLLabelElement | null)?.control ?? found
}

/**
 * 누른 것이 사라지거나 그 위에 대화상자가 열리면, 두 번 누를 때 두 번째는 그 자리에 새로 온 것이 받는다(다음 줄의 삭제, 확인 버튼).
 * 보고 누른 것이 아니므로 무시한다. 처음 누른 것이 그대로 있으면 빠른 입력이므로 막지 않는다.
 */
/** 처음 누른 것이 사라지지 않고 화면이 굴러가 자리만 옮겨졌는지. 그 자리의 다른 버튼은 보고 누른 것이므로 막지 않는다. */
function movedAway({ control, rect }: { control: Element | null; rect: DOMRect | null }): boolean {
  if (!control?.isConnected || !rect) return false
  const now = control.getBoundingClientRect()
  return Math.abs(now.x - rect.x) > 1 || Math.abs(now.y - rect.y) > 1
}

export function ignoreDoublePress(view: Window): () => void {
  let last: { x: number; y: number; time: number; control: Element | null; rect: DOMRect | null } | null = null
  const onClick = (event: MouseEvent) => {
    // 키보드로 누르면 자리가 없다.
    if (event.detail === 0) return
    const { clientX: x, clientY: y, timeStamp: time } = event
    const control = controlOf(event.target)
    // 이름표를 누르면 라디오가 초점을 받으며 화면이 굴러갈 수 있다. 그 뒤에 라디오로 옮겨 오는 누름은 같은 누름이다.
    const isOther = control !== last?.control
    if (
      last &&
      isOther &&
      time - last.time < GAP_MS &&
      Math.hypot(x - last.x, y - last.y) < NEAR_PX &&
      !movedAway(last) &&
      controlOf(view.document.elementFromPoint(last.x, last.y)) !== last.control
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      last.time = time
      return
    }
    last = { x, y, time, control, rect: control?.getBoundingClientRect() ?? null }
  }
  // 그사이 글을 넣었으면(메일로 받은 코드) 이어서 누른 것이 아니다. 라디오와 체크박스는 누르기만 해도 input이 오므로 뺀다.
  const forget = (event: Event) => {
    if (event.type === 'keydown' || !(event.target as Element).matches('[type=radio], [type=checkbox]')) last = null
  }
  const stopper = new AbortController()
  const options = { capture: true, signal: stopper.signal }
  view.addEventListener('click', onClick, options)
  for (const type of ['keydown', 'input']) view.addEventListener(type, forget, options)
  return () => stopper.abort()
}
