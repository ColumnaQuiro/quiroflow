// Loaded by playwright.compat.config.ts, in the runner and in every worker,
// before any spec: the names a Cypress spec expects to find.
import { createServer } from 'node:net'
import { chromium, test as base, type Browser } from '@playwright/test'
import { Cypress, cy, endTest, expect, loadCommands, pageGlobals, runBody, startTest } from './cy'

type Body = (this: any) => unknown

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer()
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})

const test = base.extend<{ cypress: null }, { launched: { browser: Browser; port: number } }>({
  // Our own launch, for the second connection remote.ts opens.
  launched: [async ({ headless, launchOptions }, use) => {
    const port = await freePort()
    const browser = await chromium.launch({ ...launchOptions, headless, args: [...(launchOptions.args ?? []), `--remote-debugging-port=${port}`] })
    await use({ browser, port })
    await browser.close()
  }, { scope: 'worker' }],
  browser: [async ({ launched }, use) => use(launched.browser), { scope: 'worker' }],
  cypress: async ({ page, context, launched }, use) => {
    await startTest(page, context, launched.port)
    await use(null)
    const errors = endTest()
    if (errors.length) throw new Error(`Uncaught error on the page: ${errors[0]}`)
  },
})

const loading = loadCommands()
const body = (fn: Body) => async (info: { skip: () => void }) => {
  await loading
  await runBody(fn as any, { skip: () => info.skip() })
}
const last = (args: any[]) => args[args.length - 1] as Body

const ORIGINAL = Error.captureStackTrace

/**
 * Playwright files a test under the line that called test(), which would be a
 * line of this file for all of them. `inner` is left out of that stack, so
 * the caller it sees is the spec.
 */
function fromSpec(call: (...args: any[]) => unknown) {
  return function registered(...args: any[]) {
    const inner = () => call(...args)
    Error.captureStackTrace = (target) => ORIGINAL(target, inner)
    try {
      return inner()
    } finally {
      Error.captureStackTrace = ORIGINAL
    }
  }
}

const skipper = (info: any) => ({ skip: () => info.skip() })
const it = (register: any) => fromSpec((title: string, ...args: any[]) => register(title, async ({ cypress: _ }: any, info: any) => body(last(args))(skipper(info))))
const describe = (register: any) => fromSpec((title: string, ...args: any[]) => register(title, () => (last(args) as any).call({ timeout() {}, retries() {} })))
const each = (register: any) => fromSpec((...args: any[]) => register(async ({ cypress: _ }: any, info: any) => body(last(args))(skipper(info))))
const all = (register: any) => fromSpec((...args: any[]) => register(async ({ launched: _ }: any, info: any) => body(last(args))(skipper(info))))

const its = Object.assign(it(test), { only: it(test.only), skip: it(test.skip) })
const describes = Object.assign(describe(test.describe), { only: describe(test.describe.only), skip: describe(test.describe.skip) })

Object.assign(globalThis, {
  cy, Cypress, expect, ...pageGlobals,
  it: its, specify: its, describe: describes, context: describes,
  before: all(test.beforeAll), after: all(test.afterAll),
  beforeEach: each(test.beforeEach), afterEach: each(test.afterEach),
})
