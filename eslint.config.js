import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist', '**/coverage', '**/.wrangler', '.harness', '**/worktrees', 'worktree', 'playwright-report', 'test-results', 'apps/android/**/build', 'apps/android/app/src/main/assets'] },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: 'ExportDefaultDeclaration', message: 'default export는 쓰지 않는다 (코딩 규칙 3장).' },
      ],
    },
  },
  { files: ['apps/web/src/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  { files: ['apps/web/src/**/*.{ts,tsx}', 'replay-lab/*.js'], languageOptions: { globals: globals.browser } },
  {
    files: ['scripts/**', 'tests/**', 'replay-lab/*.mjs', '**/*.test.*', '*.config.*', 'apps/web/*.config.*'],
    languageOptions: { globals: globals.node },
  },
  { files: ['**/*.config.{ts,js}'], rules: { 'no-restricted-syntax': 'off' } },
)
