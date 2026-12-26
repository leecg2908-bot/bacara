import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { serviceWorkerPlugin } from './serviceWorkerPlugin.ts'

export default defineConfig({
  plugins: [react(), serviceWorkerPlugin(join(import.meta.dirname, 'src/sw.ts'))],
  // 공개되는 결과물에 원본 코드가 들어가지 않도록 소스맵을 만들지 않는다.
  build: {
    outDir: process.env.SCOREBOARD_OUT_DIR ?? 'dist',
    emptyOutDir: true,
    target: 'es2023',
    sourcemap: false,
    // 작은 글꼴을 CSS에 data: 주소로 넣으면 보안 정책(font-src 'self')이 막는다.
    assetsInlineLimit: (path) => (path.endsWith('.woff2') ? false : undefined),
  },
})
