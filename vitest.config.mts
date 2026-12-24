import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    globalSetup: './tests/unit/global-setup.ts',
    globals: true,
    environment: 'node',
    // Key derivation (scrypt) and PowerShell start-ups take seconds on a busy PC.
    testTimeout: 20_000
  }
})
