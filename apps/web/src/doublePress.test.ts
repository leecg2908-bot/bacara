// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ignoreDoublePress } from './doublePress.ts'

let stop: () => void
/** 지금 그 자리에 보이는 것. jsdom은 자리를 계산하지 않는다. */
let shown: Element | null
const pressed = vi.fn()

beforeEach(() => {
  document.body.innerHTML = `
    <button id="first"><span>삭제</span></button>
    <button id="second">삭제</button>
    <label id="label">함께 삭제 <input id="box" type="checkbox"></label>
    <input id="code" inputmode="numeric">
    <select id="language"><option>한국어</option></select>
    <dialog id="dialog"></dialog>`
  document.elementFromPoint = () => shown
  document.body.addEventListener('click', pressed)
  stop = ignoreDoublePress(window)
})
afterEach(() => {
  stop()
  document.body.removeEventListener('click', pressed)
  document.body.innerHTML = ''
  Reflect.deleteProperty(document, 'elementFromPoint')
  pressed.mockClear()
})

const at = (selector: string) => document.querySelector(selector)!
function press(target: Element, time: number, { x = 100, y = 100, detail = 1 } = {}) {
  shown = target
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail })
  Object.defineProperty(event, 'timeStamp', { value: time })
  target.dispatchEvent(event)
  return event
}

it('누른 것이 사라진 자리를 잇달아 누르면 그 자리에 온 것을 누르지 않는다', () => {
  press(at('#first'), 1000)
  // 첫 줄이 지워지고 다음 줄이 같은 자리로 올라왔다.
  expect(press(at('#second'), 1250).defaultPrevented).toBe(true)
  expect(pressed).toHaveBeenCalledTimes(1)
})

it('버튼 위로 대화상자가 열려도 두 번째 누름을 대화상자가 받지 않는다', () => {
  press(at('#first'), 1000)
  press(at('#dialog'), 1200, { x: 112, y: 95 })
  press(at('#box'), 1400)
  expect(pressed).toHaveBeenCalledTimes(1)
  expect((at('#box') as HTMLInputElement).checked).toBe(false)
})

it('세 번 네 번 이어 눌러도 멈출 때까지 무시한다', () => {
  press(at('#first'), 1000)
  for (const time of [1300, 1600, 1900]) press(at('#second'), time)
  expect(pressed).toHaveBeenCalledTimes(1)
  press(at('#second'), 2500)
  expect(pressed).toHaveBeenCalledTimes(2)
})

it('같은 버튼은 아무리 빨리 눌러도 모두 받는다', () => {
  press(at('#first'), 1000)
  press(at('#first span'), 1050)
  press(at('#first'), 1100)
  expect(pressed).toHaveBeenCalledTimes(3)
})

it('멀리 있는 것, 잠시 뒤에 누른 것, 그대로 있는 것 옆을 누른 것은 막지 않는다', () => {
  press(at('#first'), 1000)
  press(at('#second'), 1100, { x: 160 })
  press(at('#first'), 1700, { x: 160 })
  expect(pressed).toHaveBeenCalledTimes(3)

  // 구슬처럼 작은 버튼 옆을 이어 눌렀다. 처음 누른 자리에는 처음 누른 것이 그대로 있다.
  press(at('#first'), 3000)
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 120, clientY: 100, detail: 1 })
  Object.defineProperty(event, 'timeStamp', { value: 3200 })
  shown = at('#first')
  at('#second').dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
})

it('처음 누른 것이 화면과 함께 밀려났으면 그 자리에 보이던 다른 버튼 누름을 막지 않는다', () => {
  // 첫 누름의 처리로 화면이 굴러가 #first가 위로 올라갔다. jsdom은 자리를 계산하지 않아 직접 흉내 낸다.
  const first = at('#first')
  const rects = [{ x: 100, y: 100 }, { x: 100, y: 40 }]
  vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => ({ ...rects.shift()!, width: 40, height: 20 }) as DOMRect)
  press(first, 1000)
  expect(press(at('#second'), 1250).defaultPrevented).toBe(false)
  expect(pressed).toHaveBeenCalledTimes(2)
})

it('처음 누른 것이 제자리에 있으면(위에 대화상자만 열림) 그대로 막는다', () => {
  const first = at('#first')
  vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => ({ x: 100, y: 100, width: 40, height: 20 }) as DOMRect)
  press(first, 1000)
  expect(press(at('#dialog'), 1250).defaultPrevented).toBe(true)
  expect(pressed).toHaveBeenCalledTimes(1)
})

it.each(['input', 'keydown'])('사이에 글을 넣었으면(%s) 막지 않는다', (type) => {
  press(at('#first'), 1000)
  at('#code').dispatchEvent(new Event(type, { bubbles: true }))
  expect(press(at('#second'), 1250).defaultPrevented).toBe(false)
})

it('사이에 목록에서 골랐으면 막지 않는다', () => {
  press(at('#first'), 1000)
  at('#language').dispatchEvent(new Event('input', { bubbles: true }))
  expect(press(at('#second'), 1250).defaultPrevented).toBe(false)
})

it('체크박스나 라디오를 고르면서 배치가 밀려도 그 자리로 온 것을 누르지 않는다', () => {
  // 고르면 브라우저가 input 이벤트도 보낸다.
  press(at('#box'), 1000)
  expect(press(at('#second'), 1150).defaultPrevented).toBe(true)
})

it('이름표를 눌러 화면이 굴러가도 이름표가 라디오로 옮겨 준 누름을 막지 않는다', () => {
  // 옮겨 주는 누름은 아래에서 직접 만든다. jsdom이 만드는 것에는 자리가 없다.
  at('#label').addEventListener('click', (event) => event.target !== at('#box') && event.preventDefault())
  press(at('#label'), 1000)
  // 라디오가 초점을 받으며 화면이 굴러가 누른 자리에 다른 버튼이 왔다.
  shown = at('#second')
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, detail: 1 })
  Object.defineProperty(event, 'timeStamp', { value: 1001 })
  at('#box').dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  // 그 자리에 온 버튼을 이어서 누르는 것은 그대로 막는다.
  expect(press(at('#second'), 1200).defaultPrevented).toBe(true)
})

it('키보드로 누른 것과 이름표가 옮겨 준 누름은 막지 않는다', () => {
  press(at('#first'), 1000)
  press(at('#second'), 1100, { detail: 0 })
  press(at('#label'), 5000)
  press(at('#box'), 5001)
  expect(pressed.mock.calls.length).toBeGreaterThanOrEqual(4)
})
