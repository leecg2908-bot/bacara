import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CaptureProbe } from './CaptureProbe.tsx'
import './captureProbe.css'

const root = document.getElementById('root')
if (!root) throw new Error('#root 요소가 없습니다.')

createRoot(root).render(
  <StrictMode>
    <CaptureProbe />
  </StrictMode>,
)
