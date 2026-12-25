import { defineConfig } from 'vite-plus'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 30_000,
  },
  lint: {
    ignorePatterns: ['dist/**', 'playground/**', 'test/.tmp/**'],
  },
  fmt: {
    ignorePatterns: ['dist/**', 'test/.tmp/**'],
    semi: false,
    singleQuote: true,
    printWidth: 110,
  },
})
