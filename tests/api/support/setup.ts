import { afterAll, afterEach, beforeAll, beforeEach, it } from 'vitest'
import { clearCookies, runTestBody } from './cy'

// describe and expect are Vitest's own (`globals: true`). What runs a test or
// a hook goes through the command queue, and Mocha's names for the two
// once-per-file hooks are kept.

type Body = (this: unknown) => unknown

const test = (register: (name: string, body: (context: { skip: () => void }) => Promise<void>) => void) => (name: string, body: Body) =>
  register(name, (context) => runTestBody(body, { skip: () => context.skip() }))

const hook = (register: (body: () => Promise<void>) => void) => (body: Body) => register(() => runTestBody(body))

Object.assign(globalThis, {
  it: Object.assign(test(it), { only: test(it.only), skip: test(it.skip) }),
  before: hook(beforeAll),
  beforeEach: hook(beforeEach),
  afterEach: hook(afterEach),
  after: hook(afterAll),
})

// Each test starts signed out, as Cypress's test isolation had it.
beforeEach(clearCookies)
