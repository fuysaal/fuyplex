import { defineConfig } from '@playwright/test'

// The specs hand their environment to the app: a NO_COLOR set by the calling tool would
// make the shells print without colours and escape codes that the tests look for.
delete process.env.NO_COLOR

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  workers: 1,
  timeout: 60_000,
  reporter: 'list'
})
