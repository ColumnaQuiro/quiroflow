import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Unit tests: code that needs no browser, no database and no server.
//
// These lived under cypress/e2e until 2026-09-23. Cypress ran them in a real
// browser against a running app and database, and paid its ~2s per-spec
// startup for each file even when every test in it finished in under half a
// second. Here they run in the typecheck job, inside `npm run preflight`, in
// a second or two.
//
// The rule for what belongs here rather than in Cypress: nothing from `cy`,
// and imports from utils/ (or libraries) only -- plain modules with no Nuxt
// auto-imports. Anything that needs the database (cy.task) or the server
// (cy.request) but no page is an API test (tests/api, vitest.api.config.ts);
// anything that opens a page is a Cypress spec.
export default defineConfig({
  // Compile TypeScript without reading the root tsconfig.json. That file
  // extends .nuxt/tsconfig.json, which only exists once `nuxt prepare` has
  // run -- and in CI that happens as npm ci's postinstall, which a
  // node_modules cache hit skips. Every test file then failed to load with
  // "failed to resolve extends ./.nuxt/tsconfig.json" (the same trap #395
  // fixed for Cypress). These tests import plain modules from utils/ and need
  // none of Nuxt's paths or types, so there is nothing to read.
  //
  // Vite 8 compiles with oxc, not esbuild, and ignores the `esbuild` option
  // (it was `esbuild: { tsconfigRaw: '{}' }`). oxc's own switch is
  // `tsconfig: false`; Vite passes it through but leaves it out of its
  // OxcOptions type, hence the cast. Checked by moving .nuxt away and running
  // the suite: without it, every file reaching server/utils fails to load.
  oxc: { tsconfig: false } as Record<string, unknown>,
  // The one path Nuxt adds that plain modules use among themselves: a module
  // under utils/ that imports another as '~/utils/...' can be tested here.
  resolve: {
    alias: { '~': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
})
