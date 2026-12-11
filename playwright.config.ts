import { defineConfig } from '@playwright/test'

// Runs against the BUILT app in out/ (npm run build first; npm run test:e2e does both).
// One check while working: npx playwright test -g "<name>"
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' }
})
