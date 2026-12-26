import { defineConfig, devices } from '@playwright/test'
import { SERVER_URL } from './tests/e2e/server.ts'

const port = 4173

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, locale: 'ko-KR', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 740 }, hasTouch: true } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: `npm run build && npm run preview --workspace @scoreboard/web -- --host 127.0.0.1 --port ${port} --strictPort`,
      env: { ...process.env, VITE_ENABLE_CAPTURE: 'true', VITE_ENABLE_PREDICTION: 'false', SCOREBOARD_OUT_DIR: '../../.wrangler/e2e-web' },
      url: `http://127.0.0.1:${port}`,
      reuseExistingServer: false,
    },
    // 로그인과 동기화는 Pages Functions와 로컬 D1까지 실제로 띄워 확인한다.
    { command: 'node scripts/e2e-server.mjs', url: `${SERVER_URL}/api/v1/health`, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
  ],
})
