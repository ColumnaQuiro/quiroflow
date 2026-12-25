import { defineConfig } from '@playwright/test'
import './tests/playwright/compat/globals'

// The browser specs under cypress/e2e, the same files, run by Playwright
// (tests/playwright/compat/cy.ts says how). Needs what a Cypress shard needs:
// the built app on localhost:3000 and a local Supabase.

export default defineConfig({
  projects: [
    { name: 'specs', testDir: 'cypress/e2e', testMatch: '**/*.cy.ts', testIgnore: '**/_perf/**' },
    { name: 'layer', testDir: 'tests/playwright/compat', testMatch: 'layer.cy.ts' },
  ],
  tsconfig: './tests/playwright/tsconfig.json',
  outputDir: 'test-results',
  // Files side by side; the tests of one file in order, as they were written.
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  reporter: process.env.CI ? [['line'], ['json']] : 'line',
  use: {
    baseURL: process.env.CYPRESS_baseUrl || 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
})
