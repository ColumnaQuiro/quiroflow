import { defineConfig } from '@playwright/test'
import { globSync, readFileSync } from 'node:fs'
import './tests/playwright/compat/globals'

// The browser specs under cypress/e2e, the same files, run by Playwright
// (tests/playwright/compat/cy.ts says how). Needs what a Cypress shard needs:
// the built app on localhost:3000 and a local Supabase.

// The stand-ins for Meta and GoCardless listen on one port each, so the specs
// that start one take turns, beside all the others.
const onePort = globSync('cypress/e2e/**/*.cy.ts', { cwd: import.meta.dirname })
  .filter((file) => /MetaGraphStub|gocardless:/.test(readFileSync(`${import.meta.dirname}/${file}`, 'utf8')))
  .map((file) => `**/${file}`)

export default defineConfig({
  projects: [
    { name: 'one-port', testDir: 'cypress/e2e', testMatch: onePort, workers: 1 },
    { name: 'specs', testDir: 'cypress/e2e', testMatch: '**/*.cy.ts', testIgnore: ['**/_perf/**', ...onePort] },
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
