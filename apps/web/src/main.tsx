import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './styles/tokens.css'
import './styles/base.css'
import { App } from './App.tsx'
import { startAppUpdate } from './appUpdate.ts'
import { ServicesContext } from './app/ServicesContext.ts'
import { createServices } from './state/createServices.ts'

const root = document.getElementById('root')
if (!root) throw new Error('#root 요소가 없습니다.')

const services = await createServices()

/** 중국어 글꼴은 용량이 커서 중국어를 고를 때만 불러온다. */
const loadChineseFont = () => {
  if (services.settings.getSnapshot().locale === 'zh-Hans') void import('@fontsource-variable/noto-sans-sc/index.css')
}
loadChineseFont()
services.settings.subscribe(loadChineseFont)

createRoot(root).render(
  <StrictMode>
    <ServicesContext value={services}>
      <App />
    </ServicesContext>
  </StrictMode>,
)

// 개발 서버에서는 저장된 옛 파일이 나오지 않게 쓰지 않는다.
if (import.meta.env.PROD) startAppUpdate()
