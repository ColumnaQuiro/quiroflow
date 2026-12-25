import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// API tests: the server and the database, no browser.
//
// They need the built app on CYPRESS_baseUrl and a local Supabase, the same
// two things a Cypress shard has, so CI runs them inside one
// (scripts/e2e-shard-run.sh). They were Cypress specs that never opened a
// page; tests/api/support/cy.ts says how they run here unchanged.
export default defineConfig({
  // Not reading tsconfig.json, for the reason vitest.config.ts gives.
  oxc: { tsconfig: false } as Record<string, unknown>,
  resolve: {
    alias: { '~': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/api/**/*.test.ts'],
    setupFiles: ['tests/api/support/setup.ts'],
    environment: 'node',
    globals: true,
    // One file at a time, in one process. The crons these tests call act on
    // every clinic in the database, and the stand-ins for Meta and GoCardless
    // listen on fixed ports: two files at once would do each other's work.
    fileParallelism: false,
    isolate: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // As cypress.config.ts has it.
    retry: 2,
  },
})
