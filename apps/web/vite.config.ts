import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { serviceWorkerPlugin } from './serviceWorkerPlugin.ts'

export default defineConfig({
  plugins: [react(), serviceWorkerPlugin(join(import.meta.dirname, 'src/sw.ts'))],
  // 공개되는 결과물에 원본 코드가 들어가지 않도록 소스맵을 만들지 않는다.
  build: { target: 'es2023', sourcemap: false },
})
