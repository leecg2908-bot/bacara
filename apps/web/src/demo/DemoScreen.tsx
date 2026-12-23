// 개발 서버에서만 여는 화면 모음. 상태별 모양을 눈으로 확인한다.
import type { ReactNode } from 'react'
import { useLocation } from '../router.tsx'
import './demo.css'

export interface Demo {
  /** '/demo/scoreboard'의 마지막 부분 */
  path: string
  title: string
  /** 상태 이름과 그리는 함수. 화면 하나를 통째로 그려도 된다. */
  states: Record<string, () => ReactNode>
}

const modules = import.meta.glob<{ demo: Demo }>('./pages/*.tsx', { eager: true })
const demos = Object.values(modules).map((module) => module.demo)

/** /demo/이름?state=상태 */
export function DemoScreen() {
  const { pathname, search } = useLocation()
  const demo = demos.find((item) => `/demo/${item.path}` === pathname)
  if (!demo) {
    return (
      <main className="demo-index">
        <h1>데모</h1>
        <ul>
          {demos.map((item) => (
            <li key={item.path}>
              <a href={`/demo/${item.path}`}>{item.title}</a>
            </li>
          ))}
        </ul>
      </main>
    )
  }
  const names = Object.keys(demo.states)
  const query = new URLSearchParams(search)
  const selected = query.get('state') ?? names[0] ?? ''
  return (
    <div data-demo={demo.path} data-state={selected}>
      {/* 화면을 찍을 때는 &bare로 아래쪽 상태 목록을 숨긴다. */}
      <nav hidden={query.has('bare')} className="demo-states" aria-label="데모 상태">
        {names.map((name) => (
          <a key={name} href={`?state=${name}`} aria-current={name === selected ? 'page' : undefined}>
            {name}
          </a>
        ))}
      </nav>
      {demo.states[selected]?.()}
    </div>
  )
}
