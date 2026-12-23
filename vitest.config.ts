import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{packages,apps,functions,scripts,tests}/**/*.{test.ts,test.tsx,test.mjs,verify.ts}'],
    setupFiles: ['apps/web/src/testing/setup.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
    coverage: {
      include: ['packages/*/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}', 'functions/**/*.ts'],
      exclude: ['**/*.test.*', 'apps/web/src/{dev,demo,testing}/**'],
    },
  },
})
