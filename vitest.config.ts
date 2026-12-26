import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    env: { VITE_ENABLE_CAPTURE: 'true' },
    include: ['{packages,apps,functions,scripts,tests,replay-lab}/**/*.{test.ts,test.tsx,test.mjs,verify.ts}'],
    setupFiles: ['apps/web/src/testing/setup.ts'],
    // 화면을 기다리는 시간(5초)보다 길어야, 나타나지 않았을 때 무엇을 찾지 못했는지 알려 준다.
    testTimeout: 10_000,
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
    coverage: {
      include: ['packages/*/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}', 'functions/**/*.ts'],
      exclude: ['**/*.test.*', 'apps/web/src/{dev,demo,testing}/**'],
    },
  },
})
