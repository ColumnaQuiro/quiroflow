// What each spec file touches: the pages it opens and the server routes it
// calls, by path. A full pass in CI writes them down, one file per spec, and
// scripts/e2e-affected.mjs reads them to know which specs a change can reach.
import { appendFileSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { test, type BrowserContext, type Page } from '@playwright/test'

const DIR = process.env.E2E_TOUCHES
const APP = new URL(process.env.CYPRESS_baseUrl || 'http://localhost:3000')
const ROOT = resolve(import.meta.dirname, '../../..')
const seen = new Set<string>()
let spec: string | undefined

function touch(kind: 'page' | 'route' | 'ran', href: string) {
  if (!DIR) return
  let url: URL
  try { url = new URL(href, APP) } catch { return }
  if (url.port !== APP.port || !/^https?:$/.test(url.protocol)) return
  // Outside a test (a late event) it belongs to the last one.
  try { spec = relative(ROOT, test.info().file) } catch { /* not in a test */ }
  if (!spec) return
  const line = `${kind} ${url.pathname}`
  if (seen.has(`${spec} ${line}`)) return
  seen.add(`${spec} ${line}`)
  mkdirSync(DIR, { recursive: true })
  appendFileSync(join(DIR, `${spec.replaceAll('/', '~')}.txt`), `${line}\n`)
}

const ASSET = /^\/(_nuxt|_ipx|__nuxt)\/|\.(js|css|png|jpe?g|svg|webp|avif|ico|woff2?|mp4|webm|wasm|task|webmanifest)$/

export function watchTouches(context: BrowserContext, first: Page) {
  if (!DIR) return
  // Some specs only talk to the database: that they touch nothing is worth knowing too.
  touch('ran', '/')
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (!ASSET.test(url.pathname)) touch('route', request.url())
  })
  // Both a page opened by address and one the app moves to by itself.
  const watch = (page: Page) => page.on('framenavigated', (frame) => touch('page', frame.url()))
  watch(first)
  context.on('page', watch)
}

export const touchRoute = (href: string) => touch('route', href)

// The tasks run here, in Node, and some call the server themselves.
if (DIR) {
  const original = globalThis.fetch
  globalThis.fetch = (input, init) => {
    touch('route', input instanceof Request ? input.url : String(input))
    return original(input, init)
  }
}
