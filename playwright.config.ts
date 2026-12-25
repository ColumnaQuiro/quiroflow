import { defineConfig } from '@playwright/test'

// A pilot: ten Cypress specs rewritten for Playwright, to measure whether
// moving the rest is worth it (.github/workflows/playwright-pilot.yml runs
// both against the same server and compares). The Cypress originals still
// run in CI; nothing here replaces them yet.
//
// Needs what a Cypress shard needs: the built app on localhost:3000 and a
// local Supabase.
export default defineConfig({
  testDir: 'tests/playwright',
  testMatch: '**/*.spec.ts',
  // Not the root one: it extends .nuxt/tsconfig.json, which exists only once
  // `nuxt prepare` has run.
  tsconfig: './tests/playwright/tsconfig.json',
  outputDir: 'test-results',
  // Every test seeds a clinic of its own, so tests of one file can run side
  // by side as well as files.
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.CYPRESS_baseUrl || 'http://localhost:3000',
    // As cypress.config.ts has it.
    viewport: { width: 1440, height: 900 },
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
})
