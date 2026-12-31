// `cy`, on Playwright.
//
// The browser specs under cypress/e2e are written with Cypress's commands.
// This runs those same files, unchanged, in Playwright: the commands keep
// their names and their ordering rules, and what does the work underneath is
// Playwright's browser, with real clicks and keys and several tests at once
// on one machine.
//
// - Commands queue when called and run once the function that called them has
//   returned; commands queued inside a `.then()` run before what follows it.
// - Looking (`get`, `contains`, `find`, `should`…) is repeated as a whole
//   until it passes or its timeout is up. It runs inside the page
//   (page-lib.js), so a chain of five costs one round trip.
// - Acting (`click`, `type`…) happens once, on the elements found.
// - A callback that reads the page (`$el[0].getBoundingClientRect()`) does so
//   through remote.ts.
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createServerClient } from '@supabase/ssr'
import type { BrowserContext, CDPSession, ElementHandle, Page, Request, Route } from '@playwright/test'
import * as chai from 'chai'
import { minimatch } from 'minimatch'
import { automationTasks } from '../../../cypress/support/tasks/automations'
import { dbTasks } from '../../../cypress/support/tasks/db'
import { gocardlessTasks } from '../../../cypress/support/tasks/gocardless'
import { googleAdsTasks } from '../../../cypress/support/tasks/googleAds'
import { oauthTasks } from '../../../cypress/support/tasks/oauth'
import { pdfTasks } from '../../../cypress/support/tasks/pdf'
import { routeTasks } from '../../../cypress/support/tasks/routes'
import { Remote, isRemote } from './remote'
import { touchRoute, watchTouches } from './touches'

type Callback = (...args: any[]) => any
interface Item { op?: string; id?: number; args?: unknown[]; should?: string }

const BASE_URL = process.env.CYPRESS_baseUrl || 'http://localhost:3000'
const SUPABASE_URL = process.env.NUXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321'
const DOWNLOADS = resolve('cypress/downloads')
// Cypress gives up after four seconds. Several tests share a machine here, and
// a longer limit only costs time when a test is failing anyway.
const TIMEOUT = 10_000

// The tasks write with the service role: only ever a local stack.
if (!['127.0.0.1', 'localhost'].includes(new URL(SUPABASE_URL).hostname)) {
  throw new Error(`The browser tests only run against a local Supabase, not ${new URL(SUPABASE_URL).hostname}`)
}

const tasks: Record<string, Callback> = { ...dbTasks, ...routeTasks, ...pdfTasks, ...automationTasks, ...gocardlessTasks, ...googleAdsTasks, ...oauthTasks } as any
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const asJson = (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

// --- The running test -------------------------------------------------------

interface Interception { alias?: string; request: any; response?: any; error?: Error; seen?: boolean; done: Promise<void> }

class Run {
  aliases = new Map<string, () => Promise<Subject> | Subject>()
  interceptions: Interception[] = []
  scope: Item[] = []
  errors: string[] = []
  downloads: string[] = []
  remote?: Remote
  cdp?: CDPSession
  /** Something was clicked or typed since the last time we waited for its saves. */
  acted = false
  /** The same, since a callback last read the page. */
  touched = false
  saving = new Set<Request>()
  constructor(public page: Page, public context: BrowserContext, public debugPort: number) {}

  async openRemote() {
    if (!this.remote) {
      this.remote = await Remote.open(this.page, this.debugPort)
      this.remote.onError = (error) => this.errors.push(`onBeforeLoad: ${error.stack}`)
    }
    return this.remote
  }

  async session() {
    this.cdp ??= await this.context.newCDPSession(this.page)
    return this.cdp
  }
}

let current: Run | undefined
const run = () => {
  if (!current) throw new Error('this command needs a page, and before()/after() have none')
  return current
}

export async function startTest(page: Page, context: BrowserContext, debugPort: number) {
  const r = (current = new Run(page, context, debugPort))
  await context.addInitScript({ content: IN_PAGE })
  page.on('pageerror', (error) => {
    if (!/ResizeObserver loop/.test(error.message)) r.errors.push(error.stack || error.message || String(error))
  })
  watchTouches(context, page)
  const done = (q: Request) => { r.saving.delete(q) }
  context.on('request', (q) => { if (/^(POST|PATCH|PUT|DELETE)$/.test(q.method())) r.saving.add(q) })
  context.on('requestfinished', done)
  context.on('requestfailed', done)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  // Cypress answers yes to every confirm().
  page.on('dialog', (dialog) => void dialog.accept().catch(() => {}))
  page.on('download', (download) => {
    const path = join(DOWNLOADS, download.suggestedFilename())
    r.downloads.push(path)
    mkdirSync(DOWNLOADS, { recursive: true })
    void download.saveAs(path).catch(() => {})
  })
}

export function endTest() {
  const r = current
  current = undefined
  r?.remote?.close()
  for (const path of r?.downloads ?? []) rmSync(path, { force: true })
  return r?.errors ?? []
}

// Built on first use: jQuery needs a document, and there is none yet when an
// init script runs.
const IN_PAGE = `if (window.top === window) {
  try {
    // cypress/support/e2e.ts: a click on a visit opens its full panel.
    if (localStorage.getItem('quiroflow-calendar-click-opens-panel') === null) localStorage.setItem('quiroflow-calendar-click-opens-panel', '1')
  } catch {}
  Object.defineProperty(window, '__cy', { configurable: true, get() {
    if (!document.documentElement) return undefined
    delete window.__cy
    const module = { exports: {} };
    (function (module, exports) {${readFileSync(createRequire(import.meta.url).resolve('jquery'), 'utf8')}
    }).call(window, module, module.exports)
    const $ = module.exports
    ${readFileSync(join(import.meta.dirname, 'page-lib.js'), 'utf8')}
    return window.__cy
  } })
}`

/**
 * After a click, until what it saves has been saved. The specs read the
 * database, or leave the page, straight after an action; in Cypress the gap
 * between two commands was long enough for the request to have landed.
 */
async function saved() {
  const r = current
  if (!r?.acted) return
  r.acted = false
  const end = Date.now() + 3_000
  let quiet = 0
  while (quiet < 3 && Date.now() < end) {
    await sleep(20)
    quiet = r.saving.size ? 0 : quiet + 1
  }
}

/**
 * Between one action and the next: what the last one changed gets drawn, and
 * a save it started gets a moment to land. Nobody's hands are faster.
 */
async function settleDown() {
  const r = run()
  if (!r.acted) return
  await inPage(() => new Promise<void>((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 100) }), null).catch(() => {})
  for (const end = Date.now() + 500; r.saving.size && Date.now() < end;) await sleep(10)
}

const failOnPageError = () => {
  const error = current?.errors[0]
  if (error) throw new Error(`Uncaught error on the page: ${error}`)
}

/** Runs in the page, again if the page went away under it. */
async function inPage<T>(fn: (arg: any) => T | Promise<T>, arg: unknown, ms = TIMEOUT): Promise<T> {
  const end = Date.now() + ms + 5_000
  for (;;) {
    try {
      return await run().page.evaluate(fn as any, arg)
    } catch (error) {
      const text = String((error as Error).message)
      if (Date.now() > end || !/context was destroyed|navigat|Cannot find context|__cy is not defined|reading '(poll|keep|els|el)'|Inspected target/i.test(text)) throw error
      await sleep(50)
    }
  }
}

// --- Subjects ---------------------------------------------------------------

/** What a chain is about: elements (as the steps that find them) or a value (as how to get it). */
type Subject = { items: Item[] } | { get: () => any }
type Op =
  | { page: Item }
  | { node: (value: any) => any; needsElements?: boolean; keeps?: boolean }

const value = (v: unknown): Subject => ({ get: () => v })
const elements = (id: number): Subject => ({ items: [{ op: 'ids', id }] })
const isPage = (s: Subject): s is { items: Item[] } => 'items' in s
const wire = (v: any): any => (v instanceof RegExp ? { __re: [v.source, v.flags] } : v)
const serialisable = (args: unknown[]) => args.every((a) => a === null || a instanceof RegExp || typeof a !== 'object' && typeof a !== 'function')

const $ = (id: number) => run().remote!.evaluate(`__cy.els(${id})`)

/** Page objects a callback returned become elements again; the rest are values. */
function subjectOf(v: any): Subject {
  if (!isRemote(v)) return value(v)
  const id = run().remote!.call('function () { return this.jquery ? __cy.keep(this.toArray()) : this.nodeType === 1 ? __cy.keep([this]) : 0 }', v, []) as number
  return id ? elements(id) : value(v)
}

/** Finds and checks, over and over, until it all holds. */
async function resolveOps(base: Subject, ops: Op[], ms: number): Promise<Subject> {
  const end = Date.now() + ms
  for (;;) {
    failOnPageError()
    try {
      return await once(base, ops, end)
    } catch (error) {
      if ((error as any).fatal || Date.now() > end) throw error
      await sleep(50)
    }
  }
}

async function once(base: Subject, ops: Op[], end: number): Promise<Subject> {
  let items: Item[] | null = isPage(base) ? [...base.items] : null
  let got: any = isPage(base) ? undefined : await base.get()
  let id: number | undefined
  const look = async (more: Item[]) => {
    const list = [...(items ?? []), ...more]
    const left = Math.max(0, end - Date.now())
    const r: any = await inPage(([l, m]: any) => (window as any).__cy.poll(l, m), [list, left], left)
    if (r.fatal) throw Object.assign(new Error(r.fatal), { fatal: true })
    if (r.error) throw new Error(r.error)
    return { r, used: r.next - (items ?? []).length }
  }
  let i = 0
  while (i < ops.length) {
    if (items) {
      const more: Item[] = []
      while (i + more.length < ops.length && 'page' in ops[i + more.length]!) more.push((ops[i + more.length] as { page: Item }).page)
      if (more.length || id === undefined) {
        const { r, used } = await look(more)
        i += used
        if (r.id !== undefined) items = [{ op: 'ids', id: (id = r.id) }]
        else { items = null; got = r.value }
        continue
      }
    }
    const op = ops[i++]!
    if ('page' in op) {
      // A step meant for elements, on a value: the same check, by chai.
      const { page: item } = op
      if (item.should) got = assertValue(got, item.should, (item.args ?? []).map((a: any) => (a?.__re ? new RegExp(a.__re[0], a.__re[1]) : a)))
      else if (item.op === 'its') {
        // `.its('gone').should('be.undefined')`: the check decides.
        const next = ops[i]
        got = path(got, item.args![0] as string, !!next && ('page' in next ? !!next.page.should : !!next.keeps))
      }
      else if (item.op === 'invoke') got = invoke(got, item.args!)
      else {
        const s = subjectOf(got)
        if (!isPage(s)) throw Object.assign(new Error(`.${item.op}() needs elements, not ${String(got)}`), { fatal: true })
        items = s.items
        id = undefined
        i--
      }
      continue
    }
    let subject = got
    if (items && op.needsElements !== false) {
      await run().openRemote()
      subject = $(id!)
    }
    const result = await op.node(subject)
    if (!op.keeps) { items = null; got = result }
  }
  if (items) {
    if (id === undefined) return elements((await look([])).r.id)
    return elements(id)
  }
  return value(got)
}

function path(from: any, keys: string | number, missing = false) {
  let v = from
  for (const key of String(keys).split('.')) v = v?.[key]
  if (v === undefined && !missing) throw new Error(`cy.its(): '${keys}' does not exist on ${preview(from)}`)
  return v
}
function invoke(from: any, [name, ...args]: unknown[]) {
  const fn = path(from, name as string)
  return isRemote(from) ? fn(...args) : fn.apply(from, args)
}
const preview = (v: unknown) => { try { return isRemote(v) ? 'a page object' : JSON.stringify(v)?.slice(0, 500) } catch { return String(v) } }

// --- Assertions -------------------------------------------------------------

chai.config.truncateThreshold = 400
chai.use((c, utils) => {
  // On elements, the checks chai-jquery and Cypress add: done in the page.
  const onElements = (v: any) => isRemote(v) && !!v.jquery
  const check = (assertion: any, name: string, args: unknown[]) => {
    const subject = utils.flag(assertion, 'object')
    const r = run().remote!.call('function (n, a) { return __cy.check(this.toArray(), n, a) }', subject, [name, args])
    assertion.assert(r.pass, `expected elements to ${name} ${preview(args)}, got ${String(r.got)}`, `expected elements not to ${name} ${preview(args)}`)
    if ('value' in r && !utils.flag(assertion, 'negate')) utils.flag(assertion, 'object', r.value)
  }
  const A = c.Assertion as any
  for (const name of ['attr', 'class', 'css', 'value', 'prop', 'html', 'id', 'descendants', 'data', 'text']) {
    A.addMethod(name, function (this: any, ...args: unknown[]) { check(this, `have.${name}`, args) })
  }
  for (const name of ['visible', 'hidden', 'disabled', 'enabled', 'checked', 'selected', 'focused']) {
    A.addProperty(name, function (this: any) { check(this, `be.${name}`, []) })
  }
  A.addProperty('focus', function (this: any) { check(this, 'be.focused', []) })
  A.overwriteProperty('exist', (original: Callback) => function (this: any) {
    const v = utils.flag(this, 'object')
    if (onElements(v)) this.assert(v.length > 0, 'expected elements to exist', 'expected elements not to exist')
    else original.call(this)
  })
  A.overwriteProperty('empty', (original: Callback) => function (this: any) {
    if (onElements(utils.flag(this, 'object'))) check(this, 'be.empty', [])
    else original.call(this)
  })
  // Each read of an element from the page is a new object here.
  for (const name of ['equal', 'equals', 'eq']) {
    A.overwriteMethod(name, (original: Callback) => function (this: any, ...args: unknown[]) {
      const v = utils.flag(this, 'object')
      if (isRemote(v) && isRemote(args[0]) && !utils.flag(this, 'deep')) this.assert(run().remote!.call('function (o) { return this === o }', v, [args[0]]), 'expected the same object of the page', 'expected another object of the page')
      else original.apply(this, args)
    })
  }
  const containOnElements = (original: Callback) => function (this: any, ...args: unknown[]) {
    if (onElements(utils.flag(this, 'object'))) check(this, 'contain', args)
    else original.apply(this, args)
  }
  for (const name of ['contain', 'include', 'contains', 'includes']) A.overwriteChainableMethod(name, containOnElements, (original: Callback) => function (this: any) { original.call(this) })
  A.overwriteMethod('match', (original: Callback) => function (this: any, ...args: unknown[]) {
    if (onElements(utils.flag(this, 'object'))) check(this, 'match', args)
    else original.apply(this, args)
  })
  // sinon-chai, for cy.stub() and cy.spy().
  const calls = (name: string, test: (n: number) => boolean) => A.addProperty(name, function (this: any) {
    const n = utils.flag(this, 'object')?.callCount
    this.assert(test(n), `expected it to have been ${name}, was called ${n} times`, `expected it not to have been ${name}, was called ${n} times`)
  })
  calls('called', (n) => n > 0)
  calls('calledOnce', (n) => n === 1)
  calls('calledTwice', (n) => n === 2)
  A.addMethod('callCount', function (this: any, wanted: number) {
    const n = utils.flag(this, 'object')?.callCount
    this.assert(n === wanted, `expected ${wanted} calls, got ${n}`, `expected not ${wanted} calls`)
  })
  const calledWith = function (this: any, ...wanted: unknown[]) {
    const all = (utils.flag(this, 'object')?.args ?? []) as unknown[][]
    const hit = all.some((args) => wanted.every((w, i) => { try { c.expect(args[i]).to.deep.equal(w); return true } catch { return false } }))
    this.assert(hit, `expected a call with ${preview(wanted)}, got ${preview(all)}`, `expected no call with ${preview(wanted)}`)
  }
  A.addMethod('calledWith', calledWith)
  A.addMethod('calledOnceWith', calledWith)
})
export const expect = chai.expect

function assertValue(subject: any, check: string, args: unknown[]) {
  let assertion: any = expect(subject)
  const words = check.split('.')
  const last = words.pop()!
  for (const word of words) {
    assertion = assertion[word]
    if (assertion === undefined) throw Object.assign(new Error(`cy.should(): unknown assertion '${check}'`), { fatal: true })
  }
  const final = assertion[last]
  if (final === undefined) throw Object.assign(new Error(`cy.should(): unknown assertion '${check}'`), { fatal: true })
  // `have.length` and `contain` are both a word and a function.
  const after = typeof final === 'function' ? final.apply(assertion, args) : final
  // `have.property` and `have.attr` go on with what they found.
  return after && typeof after === 'object' && '__flags' in after && !words.includes('not') && last === 'property' ? (chai.util.flag(after, 'object') as unknown) : subject
}

// --- The queue --------------------------------------------------------------

interface Command {
  chain: Chain
  /** Looks or checks; joined to its neighbours and repeated with them. */
  op?: Op
  timeout?: number
  run?: (subject: Subject, chain: Chain) => Promise<unknown>
}

// The queue the running callback adds to. It follows the callback through its
// awaits, so an async one that is still going does not lend its queue out.
const queues = new AsyncLocalStorage<Command[]>()

async function drain(commands: Command[]) {
  for (let i = 0; i < commands.length;) {
    failOnPageError()
    const { chain, op, run: act } = commands[i]!
    if (act) {
      const after = await act(chain.subject, chain)
      // About something else now: how the old subject was found no longer says.
      if (after && after !== chain.subject) chain.query = undefined
      if (after) chain.subject = after as Subject
      i++
      continue
    }
    // Everything this chain looks at next, up to its next action.
    const ops = [op!]
    let ms = commands[i]!.timeout ?? 0
    let next = i + 1
    while (next < commands.length && commands[next]!.chain === chain && commands[next]!.op) {
      ops.push(commands[next]!.op!)
      ms = Math.max(ms, commands[next]!.timeout ?? 0)
      next++
    }
    // A bare query that is about to be acted on or named stays a query.
    chain.timeout = ms || chain.timeout || TIMEOUT
    chain.query = { base: chain.subject, ops }
    chain.subject = await resolveOps(chain.subject, ops, chain.timeout)
    i = next
  }
}

/** Runs a function that queues commands, then the commands. */
async function runCallback(fn: Callback, args: unknown[], self?: unknown): Promise<{ subject?: Subject }> {
  const own: Command[] = []
  let result = queues.run(own, () => fn.apply(self, args))
  // A Chain has a `then` too, and is not a promise.
  if (result && !(result instanceof Chain) && !isRemote(result) && typeof result.then === 'function') result = await result
  await drain(own)
  if (result instanceof Chain) return { subject: result.subject }
  if (result !== undefined) return { subject: subjectOf(result) }
  return { subject: own.length ? own[own.length - 1]!.chain.subject : undefined }
}

const context: Record<string, unknown> = {}
/** The body of a test or a hook. */
export async function runBody(fn: Callback, self: Record<string, unknown>) {
  await runCallback(fn, [], new Proxy(self, { get: (t, k) => (k in t ? t[k as string] : context[k as string]) }))
}

/** The subject as a callback gets it. */
async function handOver(subject: Subject, fn: Callback): Promise<any> {
  if (!isPage(subject)) return subject.get()
  if (fn.length === 0) return undefined
  // Read once, so what was just clicked gets to be drawn first.
  if (run().touched) {
    run().touched = false
    await inPage(() => new Promise<void>((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 100) }), null)
  }
  const { id } = await settle(subject)
  await run().openRemote()
  return $(id)
}

/** Elements, looked up now: their number in the page and how many. */
async function settle(subject: Subject, ms = TIMEOUT): Promise<{ id: number; count: number }> {
  if (!isPage(subject)) {
    const s = subjectOf(await subject.get())
    if (!isPage(s)) throw new Error('this command needs elements')
    return settle(s, ms)
  }
  const r: any = await inPage(([l, m]: any) => (window as any).__cy.poll(l, m), [subject.items, ms], ms)
  if (r.error || r.fatal) throw new Error(r.error ?? r.fatal)
  return r
}

interface Options { timeout?: number; force?: boolean; multiple?: boolean; [key: string]: any }
const isOptions = (v: unknown): v is Options => !!v && typeof v === 'object' && !(v instanceof RegExp) && !Array.isArray(v)
const splitOptions = (args: any[]): [any[], Options] => (isOptions(args[args.length - 1]) ? [args.slice(0, -1), args[args.length - 1]] : [args, {}])

class Chain {
  subject: Subject = value(undefined)
  query?: { base: Subject; ops: Op[] }
  timeout?: number
  intercept?: Intercept

  private push(c: Omit<Command, 'chain'>) {
    const queue = queues.getStore()
    if (!queue) throw new Error('cy.* was called outside a test')
    queue.push({ chain: this, ...c })
    return this
  }
  run(act: Command['run']) { return this.push({ run: act }) }
  look(op: Op, timeout?: number) { return this.push({ op, timeout }) }
  step(op: string, args: any[]) {
    const [rest, options] = splitOptions(args)
    return this.look({ page: { op, args: rest.map(wire) } }, options.timeout)
  }

  then(...args: any[]) {
    const fn = args[args.length - 1] as Callback
    return this.run(async (subject) => (await runCallback(fn, [await handOver(subject, fn)])).subject)
  }

  should(check: string | Callback, ...args: unknown[]) {
    if (typeof check === 'function') return this.look({ node: (v) => { check(v) }, needsElements: check.length > 0, keeps: true })
    if (!serialisable(args)) return this.look({ node: (v) => { assertValue(v, check, args) }, keeps: true })
    return this.look({ page: { should: check, args: args.map(wire) } })
  }
  and(check: string | Callback, ...args: unknown[]) { return this.should(check, ...args) }

  its(key: string | number) { return this.look({ page: { op: 'its', args: [key] } }) }
  invoke(...args: any[]) {
    if (isOptions(args[0])) args = args.slice(1)
    return serialisable(args) ? this.look({ page: { op: 'invoke', args } }) : this.look({ node: (v) => invoke(v, args) })
  }

  as(name: string) {
    return this.run(async (subject) => {
      if (this.intercept) { this.intercept.alias = name; return }
      if (isPage(subject)) {
        // Found again each time it is used, as Cypress does.
        const { base, ops } = this.query ?? { base: subject, ops: [] }
        const looks = ops.filter((op) => !('page' in op && op.page.should) && !('node' in op && op.keeps))
        run().aliases.set(name, () => (isPage(base) && looks.every((op) => 'page' in op) ? { items: [...base.items, ...looks.map((op) => (op as { page: Item }).page)] } : subject))
      } else {
        const v = await subject.get()
        context[name] = v
        if (current) current.aliases.set(name, () => subject)
        else outside.set(name, subject)
      }
    })
  }

  within(...args: any[]) {
    const fn = args[args.length - 1] as Callback
    return this.run(async (subject) => {
      if (!isPage(subject)) subject = subjectOf(await subject.get())
      if (!isPage(subject)) throw new Error('.within() needs an element')
      const r = run()
      const outer = r.scope
      const looks = this.query
      // Kept as steps, so a scope that is rendered again is found again.
      r.scope = looks && isPage(looks.base) && looks.ops.every((op) => 'page' in op)
        ? [...looks.base.items, ...looks.ops.map((op) => (op as { page: Item }).page).filter((i) => !i.should)]
        : subject.items
      try {
        await runCallback(fn, [await handOver(subject, fn)])
      } finally {
        r.scope = outer
      }
      return subject
    })
  }

  each(fn: Callback) {
    return this.run(async (subject) => {
      if (isPage(subject)) {
        const { id, count } = await settle(subject)
        await run().openRemote()
        for (let i = 0; i < count; i++) if ((await runEach(fn, () => run().remote!.evaluate(`__cy.els(${id}).eq(${i})`), i)) === false) break
      } else {
        const list = await subject.get()
        for (let i = 0; i < list.length; i++) if ((await runEach(fn, () => list[i], i)) === false) break
      }
      return subject
    })
  }

  // --- Acting ---

  private act(name: string, args: any[], one: (el: ElementHandle<HTMLElement>, rest: any[], options: Options) => Promise<void>, many = false) {
    const [rest, options] = splitOptions(args)
    const query = () => this.query
    return this.run(async (subject) => {
      const end = Date.now() + (options.timeout ?? TIMEOUT)
      const from = query()
      this.query = undefined
      const looked = run().acted && from
      await settleDown()
      // Found before the page had settled: look again.
      if (looked) subject = await resolveOps(looked.base, looked.ops, Math.max(1, end - Date.now()))
      // `cy.window().trigger('pointermove')`: the rest of a drag happens there.
      if (name === 'trigger' && !isPage(subject)) {
        const got: any = await subject.get()
        if (isRemote(got) && got.nodeType !== 1 && got.jquery === undefined) {
          const { force: _f, timeout: _t, scrollBehavior: _s, eventConstructor: _e, waitForAnimations: _w, ...event } = options
          run().acted = run().touched = true
          await inPage(([on, t, o]: any) => (window as any).__cy.trigger(on === 9 ? document : window, t, null, o), [got.nodeType ?? 0, this.eventType, event])
          return subject
        }
      }
      // Short tries, each on what the query finds by then: a day that was free
      // when it was found and is not any more is not the one to click.
      for (let attempt = 1_000; ; attempt = Math.min(attempt * 2, 4_000)) {
        const { id, count } = await settle(subject, options.timeout)
        if (!count) throw new Error(`cy.${name}() found nothing to act on`)
        if (count > 1 && !many && !options.multiple) throw new Error(`cy.${name}() can only be called on a single element, and this is ${count}`)
        const left = end - Date.now()
        try {
          for (let i = 0; i < count; i++) {
            const handle = await inHandle(id, i)
            if (!handle) throw new Error('Element is not attached to the DOM')
            run().acted = run().touched = true
            await one(handle, rest, { ...options, timeout: from ? Math.max(200, Math.min(attempt, left)) : Math.max(200, left) })
          }
          return elements(id)
        } catch (error) {
          const text = String((error as Error).message)
          // Clicked; what was still going on is the page it led to.
          if (/click action done/.test(text)) return elements(id)
          // Out of time with the button already going down: give it the chance
          // to land, because a second click would undo it (a menu closes).
          if (/performing click action/.test(text) && await landed()) return elements(id)
          const again = /not attached|not connected|context was destroyed/i.test(text) || (/Timeout .* exceeded/.test(text) && !/action done/.test(text))
          if (!again || !from || Date.now() > end) throw new Error(`cy.${name}(): ${text}`, { cause: error })
          failOnPageError()
          const pressed = /was not clicked/.test(text)
          try {
            subject = await resolveOps(from.base, from.ops, pressed ? 200 : Math.max(1, end - Date.now()))
          } catch (gone) {
            // Pressing it was enough: it did its work and went away.
            if (pressed) return elements(id)
            throw gone
          }
        }
      }
    })
  }

  click(...args: any[]) { return this.act('click', args, click) }
  // Every click here is already one the browser makes.
  trustedClick() { return (this as any).click() }
  dblclick(...args: any[]) { return this.act('dblclick', args, async (el, [at], o) => el.dblclick({ timeout: o.timeout ?? TIMEOUT, position: await position(el, at) })) }
  rightclick(...args: any[]) { return this.act('rightclick', args, async (el, _r, o) => el.click({ button: 'right', timeout: o.timeout ?? TIMEOUT })) }
  type(text: string | number, options: Options = {}) { return this.act('type', [options], async (el, _r, o) => type(el, String(text), o)) }
  clear(options: Options = {}) {
    return this.act('clear', [options], async (el, _r, o) => {
      if (await el.evaluate((e) => /^(date|time|month|week|datetime-local|color|range)$/.test((e as HTMLInputElement).type))) return el.fill('', { force: o.force, timeout: o.timeout ?? TIMEOUT })
      await type(el, '{selectall}{del}', o)
    }, true)
  }
  select(wanted: any, options: Options = {}) {
    return this.act('select', [options], async (el, _r, o) => {
      const end = Date.now() + (o.timeout ?? TIMEOUT)
      const list = Array.isArray(wanted) ? wanted : [wanted]
      for (;;) {
        const indexes = await el.evaluate((e, l) => l.map((w: any) => (window as any).__cy.optionIndex(e, w)), list)
        if (!indexes.some((i: number) => i < 0)) {
          await el.selectOption(indexes.map((index: number) => ({ index })), { force: o.force, timeout: o.timeout ?? TIMEOUT })
          await el.evaluate((e) => e.focus({ preventScroll: true }))
          return
        }
        if (Date.now() > end) throw new Error(`no option ${JSON.stringify(wanted)}`)
        await sleep(50)
      }
    })
  }
  private setChecked(name: string, on: boolean, args: any[]) {
    const values = args.filter((a) => typeof a === 'string' || Array.isArray(a)).flat()
    return this.act(name, args.filter(isOptions), async (el, _r, o) => {
      const now = await el.evaluate((e) => ({ checked: (e as HTMLInputElement).checked, value: (e as HTMLInputElement).value }))
      if (now.checked === on || (values.length && !values.includes(now.value))) return
      await click(el, [], o)
    }, true)
  }
  check(...args: any[]) { return this.setChecked('check', true, args) }
  uncheck(...args: any[]) { return this.setChecked('uncheck', false, args) }
  focus() { return this.act('focus', [], (el) => el.focus()) }
  blur() { return this.act('blur', [], (el) => el.evaluate((e) => (e.ownerDocument.activeElement === e ? e.blur() : (e.ownerDocument.activeElement as HTMLElement)?.blur()))) }
  submit() {
    return this.act('submit', [], (el) => el.evaluate((e) => { if (e.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))) (e as HTMLFormElement).submit() }))
  }
  scrollIntoView(options: Options = {}) { return this.act('scrollIntoView', [options], (el) => el.evaluate((e) => e.scrollIntoView({ block: 'start', inline: 'nearest' }))) }
  scrollTo(...args: any[]) { return this.act('scrollTo', args, (el, rest) => el.evaluate(scrollTo, rest)) }
  private eventType = ''
  trigger(type: string, ...args: any[]) {
    this.eventType = type
    return this.act('trigger', args, async (el, rest, { force, scrollBehavior, timeout, eventConstructor: _e, waitForAnimations: _w, ...event }) => {
      if (!force) await el.waitForElementState('visible', { timeout: timeout ?? TIMEOUT })
      if (!force && scrollBehavior !== false) await el.scrollIntoViewIfNeeded({ timeout: timeout ?? TIMEOUT })
      await el.evaluate((e, [t, w, o]) => (window as any).__cy.trigger(e, t, w, o), [type, rest.length > 1 ? rest : rest[0], event] as any)
    })
  }
  selectFile(files: any, options: Options = {}) {
    return this.act('selectFile', [options], async (el) => {
      const list = [files].flat().map((file: any) => {
        if (typeof file === 'string') return file
        const contents = typeof file.contents === 'string' ? readFileSync(file.contents) : Buffer.from(file.contents)
        const name = file.fileName ?? (typeof file.contents === 'string' ? file.contents.split('/').pop() : 'file')
        return { name, mimeType: file.mimeType ?? mime(name), buffer: contents }
      })
      if (list.every((f) => typeof f === 'string')) await el.setInputFiles(list as string[])
      else await el.setInputFiles(list.map((f) => (typeof f === 'string' ? { name: f.split('/').pop()!, mimeType: mime(f), buffer: readFileSync(f) } : f)))
    })
  }

  // Commands that start over, called on a chain: cy.get(…).click().wait(200).
  contains(...args: any[]) {
    const [rest, options] = splitOptions(args)
    const [selector, text] = rest.length > 1 ? rest : [null, rest[0]]
    return this.look({ page: { op: 'contains', args: [selector, looseCase(text, options)] } }, options.timeout)
  }
  screenshot() { return this }
}
for (const op of ['find', 'first', 'last', 'eq', 'parent', 'parents', 'parentsUntil', 'children', 'closest', 'next', 'prev', 'nextAll', 'prevAll', 'siblings', 'filter', 'not', 'shadow']) {
  ;(Chain.prototype as any)[op] = function (this: Chain, ...args: any[]) { return this.step(op, args) }
}

async function runEach(fn: Callback, item: () => unknown, i: number) {
  let stopped = false
  await runCallback(() => { const r = fn(item(), i); if (r === false) stopped = true; return r === false ? undefined : r }, [])
  return !stopped
}

const looseCase = (text: any, options: Options) => (options.matchCase === false && typeof text === 'string' ? { __re: [text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'] } : text instanceof RegExp ? wire(text) : String(text))
const mime = (name: string) => ({ pdf: 'application/pdf', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', mp4: 'video/mp4', svg: 'image/svg+xml', json: 'application/json', txt: 'text/plain' })[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'

async function inHandle(id: number, i: number) {
  return (await run().page.evaluateHandle(([n, k]) => (window as any).__cy?.el(n, k) ?? null, [id, i])).asElement() as ElementHandle<HTMLElement> | null
}
const position = async (el: ElementHandle<HTMLElement>, at: unknown) => {
  if (at === undefined || at === 'center') return undefined
  const [x, y] = await el.evaluate((e, a) => (window as any).__cy.at(e, a), at as any)
  return { x, y }
}
async function click(el: ElementHandle<HTMLElement>, rest: any[], o: Options) {
  const at = rest.length > 1 ? rest : rest[0]
  if (o.force) return el.evaluate((e, a) => (window as any).__cy.forceClick(e, a), at)
  const modifiers = [o.ctrlKey && 'Control', o.metaKey && 'Meta', o.shiftKey && 'Shift', o.altKey && 'Alt'].filter(Boolean) as any
  await el.evaluate((e) => {
    const w = e.ownerDocument.defaultView as any
    w.__cyClicked = false
    // A menu that acts on the press itself says so by preventing it.
    w.addEventListener('mousedown', (press: Event) => { if (press.defaultPrevented) w.__cyClicked = true }, { once: true })
    w.addEventListener('click', () => { w.__cyClicked = true }, { capture: true, once: true })
  })
  await el.click({ timeout: o.timeout ?? TIMEOUT, position: await position(el, at), modifiers })
  // Drawn again between the button going down and coming up: no click at all.
  const lost = await el.evaluate((e) => !e.isConnected && (e.ownerDocument.defaultView as any)?.__cyClicked === false).catch(() => false)
  if (lost) throw new Error('Element is not attached to the DOM any more, and was not clicked')
}

/** Whether the click under way reaches the page, given a moment. */
async function landed() {
  for (const end = Date.now() + 2_000; Date.now() < end; await sleep(50)) {
    const clicked = await run().page.evaluate(() => (window as any).__cyClicked).catch(() => true)
    // Undefined: a new page, so the click led somewhere.
    if (clicked !== false) return true
  }
  return false
}

const KEYS: Record<string, string> = {
  enter: 'Enter', esc: 'Escape', escape: 'Escape', backspace: 'Backspace', del: 'Delete', downarrow: 'ArrowDown', uparrow: 'ArrowUp', leftarrow: 'ArrowLeft', rightarrow: 'ArrowRight',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert', movetostart: 'Control+Home', movetoend: 'Control+End',
}
const MODIFIERS: Record<string, string> = { ctrl: 'Control', control: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', meta: 'Meta', cmd: 'Meta', command: 'Meta' }

async function type(el: ElementHandle<HTMLElement>, text: string, o: Options) {
  const { page } = run()
  const is = await el.evaluate((e) => ({
    page: e === document.body || e === document.documentElement,
    focused: e === document.activeElement || (e !== document.body && e.contains(document.activeElement)),
    picker: /^(date|time|month|week|datetime-local|color|range)$/.test((e as HTMLInputElement).type ?? ''),
  }))
  if (is.picker) return el.fill(text, { force: o.force, timeout: o.timeout ?? TIMEOUT })
  if (!is.page && !is.focused) await (o.force ? el.focus() : click(el, [], o))
  if (!is.page) await el.evaluate((e) => (window as any).__cy.caretToEnd(e))
  const held: string[] = []
  const parts = o.parseSpecialCharSequences === false ? [text] : text.split(/(\{[^{}]+\}|\{\{\})/).filter(Boolean)
  for (const part of parts) {
    const name = part.startsWith('{') && part.endsWith('}') && o.parseSpecialCharSequences !== false ? part.slice(1, -1).toLowerCase() : null
    if (name === null) {
      if (held.length) for (const key of part) await page.keyboard.press(key)
      else for (const [n, line] of part.split('\n').entries()) {
        if (n) await page.keyboard.press('Enter')
        if (line) await page.keyboard.type(line)
      }
    } else if (name === '{') await page.keyboard.type('{')
    else if (name === 'selectall') await page.evaluate(() => { const e = document.activeElement as HTMLInputElement; if (e && 'select' in e) e.select(); else document.execCommand('selectAll') })
    else if (name === 'movetostart' || name === 'movetoend') {
      await page.evaluate((end) => { const e = document.activeElement as HTMLInputElement; try { const n = end ? e.value.length : 0; e.setSelectionRange(n, n) } catch { /* not a text field */ } }, name === 'movetoend')
    } else if (MODIFIERS[name]) {
      held.push(MODIFIERS[name]!)
      await page.keyboard.down(MODIFIERS[name]!)
    } else if (KEYS[name]) {
      await page.keyboard.press(KEYS[name]!)
      await settleDown()
    }
    else throw new Error(`cy.type(): ${part} is not a key`)
  }
  for (const key of held) await page.keyboard.up(key)
}

function scrollTo(el: HTMLElement, [x, y]: any[]) {
  const to = { left: el.scrollLeft, top: el.scrollTop }
  if (typeof x === 'number') { to.left = x; to.top = Number(y ?? 0) } else {
    if (/top/i.test(x)) to.top = 0
    if (/bottom/i.test(x)) to.top = el.scrollHeight
    if (/left/i.test(x)) to.left = 0
    if (/right/i.test(x)) to.left = el.scrollWidth
  }
  el.scrollTo({ ...to, behavior: 'instant' as ScrollBehavior })
}

const start = (act: Command['run']) => new Chain().run(act)
const from = (get: () => any, timeout?: number) => {
  const chain = new Chain()
  chain.run(async () => ({ get }))
  return chain.look({ node: (v) => v, needsElements: false }, timeout)
}

// --- Pages ------------------------------------------------------------------

/** Until Vue has attached its handlers: a click before that does nothing. */
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector('#__nuxt') as any
    if (!root) return true
    const nuxt = root.__vue_app__?.$nuxt
    return !!nuxt && nuxt.isHydrating === false
  }, undefined, { timeout: 8_000 }).catch(() => {})
}

async function navigate(go: () => Promise<any>) {
  const { page } = run()
  await saved()
  try {
    return await go()
  } catch (error) {
    // The page sent the browser somewhere else while it was loading.
    if (!/interrupted by another navigation|ERR_ABORTED|frame was detached/.test(String((error as Error).message))) throw error
    await page.waitForLoadState('load')
  } finally {
    await hydrated(page)
  }
}

async function visit(url: any, options: Options = {}) {
  if (typeof url === 'object') { options = url; url = options.url }
  const r = run()
  const target = new URL(url, BASE_URL)
  for (const [k, v] of Object.entries(options.qs ?? {})) target.searchParams.set(k, String(v))
  const headers: Record<string, string> = { ...options.headers }
  const undo: (() => unknown)[] = []
  // cypress/support/commands.ts: a visit to the public booking page is made by
  // a Spanish browser unless the spec names a language of its own.
  if (/^\/book\//.test(target.pathname) && !Object.keys(headers).some((h) => h.toLowerCase() === 'accept-language')) {
    headers['Accept-Language'] = 'es-ES,es'
    const session = await r.session()
    await session.send('Page.enable')
    const { identifier } = await session.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'languages', { value: ['es-ES', 'es'], configurable: true })` })
    undo.push(() => session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }))
  }
  if (options.onBeforeLoad) undo.push((await r.openRemote()).onDocumentStart(options.onBeforeLoad))
  if (Object.keys(headers).length) {
    await r.page.setExtraHTTPHeaders(headers)
    undo.push(() => r.page.setExtraHTTPHeaders({}))
  }
  let response: any
  try {
    response = await navigate(() => r.page.goto(target.href, { waitUntil: 'load', timeout: options.timeout ?? 60_000 }))
  } finally {
    for (const back of undo) await back()
  }
  if (response && response.status() >= 400 && options.failOnStatusCode !== false) throw new Error(`cy.visit(): ${target.href} answered ${response.status()}`)
  if (options.onLoad) options.onLoad((await r.openRemote()).evaluate('window'))
}

// --- Requests ---------------------------------------------------------------

async function request(options: any) {
  const r = run()
  await saved()
  const target = new URL(options.url, BASE_URL)
  for (const [k, v] of Object.entries(options.qs ?? {})) target.searchParams.set(k, String(v))
  const headers: Record<string, string> = { accept: '*/*' }
  for (const [k, v] of Object.entries(options.headers ?? {})) if (v !== undefined && v !== null) headers[k.toLowerCase()] = String(v)
  if (options.auth?.bearer) headers.authorization = `Bearer ${options.auth.bearer}`
  else if (options.auth) headers.authorization = `Basic ${Buffer.from(`${options.auth.username ?? options.auth.user}:${options.auth.password ?? options.auth.pass}`).toString('base64')}`
  let data: string | Buffer | undefined
  if (options.form) {
    data = new URLSearchParams(options.body).toString()
    headers['content-type'] ??= 'application/x-www-form-urlencoded'
  } else if (typeof options.body === 'string' || Buffer.isBuffer(options.body)) data = options.body
  else if (options.body !== undefined && options.body !== null) {
    data = JSON.stringify(options.body)
    headers['content-type'] ??= 'application/json'
  }
  touchRoute(target.href)
  const method = (options.method ?? 'GET').toUpperCase()
  const started = Date.now()
  const response = await r.context.request.fetch(target.href, {
    method, headers, data: typeof data === 'string' ? Buffer.from(data) : data, failOnStatusCode: false, timeout: options.timeout ?? 30_000, maxRedirects: options.followRedirect === false ? 0 : 20,
  })
  const text = (await response.body()).toString(options.encoding ?? 'utf8')
  let body: any = text
  if (!options.encoding) try { body = JSON.parse(text) } catch { /* the text is the body */ }
  if (options.failOnStatusCode !== false && response.status() >= 400) throw new Error(`cy.request(): ${method} ${target.href} answered ${response.status()}: ${text.slice(0, 1000)}`)
  const got: Record<string, any> = response.headers()
  if (got['set-cookie']) got['set-cookie'] = got['set-cookie'].split('\n')
  const location = got.location
  return {
    status: response.status(), statusText: response.statusText(), isOkStatusCode: response.status() < 400, headers: got, body, duration: Date.now() - started,
    ...(location && options.followRedirect === false ? { redirectedToUrl: new URL(location, target).href } : {}),
  }
}

// --- Intercepts -------------------------------------------------------------

interface Intercept { alias?: string }
const STATIC = ['body', 'fixture', 'statusCode', 'headers', 'forceNetworkError', 'throttleKbps', 'delay', 'delayMs']
const asReply = (v: any) => (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((k) => STATIC.includes(k)) ? v : { body: v })
const parseBody = (text: string | null | undefined) => { if (!text) return text ?? ''; try { return JSON.parse(text) } catch { return text } }

function matchesUrl(matcher: string | RegExp, url: string) {
  if (matcher instanceof RegExp) return new RegExp(matcher.source, matcher.flags.replace('g', '')).test(url)
  const { pathname, search } = new URL(url)
  return [url, pathname + search].some((v) => v === matcher || minimatch(v, matcher, { matchBase: true }))
}

async function fulfil(route: Route, reply: any) {
  const delay = reply.delay ?? reply.delayMs
  if (delay) await sleep(delay)
  if (reply.forceNetworkError) return route.abort('failed')
  const headers: Record<string, string> = {
    'access-control-allow-origin': route.request().headers().origin ?? '*', 'access-control-allow-credentials': 'true', 'access-control-expose-headers': '*',
  }
  for (const [k, v] of Object.entries(reply.headers ?? {})) headers[k.toLowerCase()] = String(v)
  let { body } = reply
  if (reply.fixture) body = fixture(reply.fixture)
  if (body instanceof ArrayBuffer) body = Buffer.from(body)
  else if (ArrayBuffer.isView(body)) body = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  else if (body !== undefined && typeof body !== 'string') {
    body = JSON.stringify(body)
    headers['content-type'] ??= 'application/json'
  }
  return route.fulfill({ status: reply.statusCode ?? 200, headers, body: body ?? '' })
}

async function intercept(self: Intercept, args: any[]) {
  let method: any
  let url: any
  let times = Infinity
  let handler: any
  if (isOptions(args[0]) && !('test' in args[0])) {
    ;({ method, url, times = Infinity } = args[0] as any)
    url ??= (args[0] as any).path ?? (args[0] as any).pathname ?? '**'
    handler = args[1]
  } else if (args.length > 1 && typeof args[0] === 'string' && /^[A-Z]+$/.test(args[0])) {
    ;[method, url, handler] = args
  } else [url, handler] = args
  const r = run()
  const wanted = (q: Request) => q.method() !== 'OPTIONS' && (!method || (method instanceof RegExp ? method.test(q.method()) : method === '*' || method.toUpperCase() === q.method()))

  await r.context.route((u) => matchesUrl(url, u.href), async (route, q) => {
    if (!wanted(q) || times <= 0) return route.fallback()
    times--
    const sent = q.postData()
    const u = new URL(q.url())
    const seen: any = { url: q.url(), method: q.method(), headers: q.headers(), body: parseBody(sent), query: Object.fromEntries(u.searchParams), httpVersion: '1.1' }
    let finish!: () => void
    const record: Interception = { request: seen, done: new Promise((done) => { finish = done }) }
    record.alias = self.alias
    r.interceptions.push(record)
    const answered = (reply: any) => { record.response = { statusCode: reply.statusCode ?? 200, headers: reply.headers ?? {}, body: reply.body ?? '' } }
    /** Lets it through and notes what came back, without holding it up. */
    let passing = false
    const pass = async (overrides?: any) => {
      await route.fallback(overrides)
      passing = true
      // Not awaited: the request only leaves once this handler has returned.
      void (async () => {
        const response = await q.response().catch(() => null)
        if (response) record.response = { statusCode: response.status(), headers: response.headers(), body: parseBody(await response.text().catch(() => '')) }
        else record.error = new Error(q.failure()?.errorText ?? 'no response')
      })().finally(finish)
    }
    try {
      // What answers a save is read before the page has it: once the page
      // moves on, the browser no longer has the body.
      if (handler === undefined && q.method() !== 'GET') {
        const response = await route.fetch()
        const raw = await response.body()
        record.response = { statusCode: response.status(), headers: response.headers(), body: parseBody(raw.toString('utf8')) }
        return await route.fulfill({ response, body: raw })
      }
      if (handler === undefined) return await pass()
      if (typeof handler !== 'function') {
        const reply = asReply(handler)
        answered(reply)
        return await fulfil(route, reply)
      }
      const before = JSON.stringify(seen.body)
      let reply: any
      let onResponse: Callback | undefined
      const req: any = Object.assign(seen, {
        reply: (a: any, b?: any, c?: any) => {
          if (typeof a === 'function') onResponse = a
          else reply = typeof a === 'number' ? { statusCode: a, body: b, headers: c } : asReply(a)
        },
        continue: (fn?: Callback) => { onResponse = fn },
        on: (event: string, fn: Callback) => { if (event === 'response' || event === 'before:response') onResponse = fn },
        destroy: () => { reply = { forceNetworkError: true } },
        redirect: (to: string, code = 302) => { reply = { statusCode: code, headers: { location: to } } },
      })
      await handler(req)
      if (req.alias) record.alias = req.alias
      const changed = JSON.stringify(seen.body) !== before
      const overrides = {
        ...(changed ? { postData: typeof seen.body === 'string' ? seen.body : JSON.stringify(seen.body) } : {}),
        ...(seen.url !== q.url() ? { url: seen.url } : {}),
      }
      if (reply) {
        answered(reply)
        return await fulfil(route, reply)
      }
      if (!onResponse) return await pass(overrides)
      const response = await route.fetch(overrides)
      const raw = await response.body()
      const text = raw.toString('utf8')
      let delay = 0
      const res: any = {
        statusCode: response.status(), headers: response.headers(), body: parseBody(text),
        setDelay: (ms: number) => { delay = ms; return res },
        send: (a?: any, b?: any, c?: any) => { if (typeof a === 'number') Object.assign(res, { statusCode: a, ...(b !== undefined ? { body: b } : {}), ...(c ? { headers: c } : {}) }); else if (a !== undefined) Object.assign(res, asReply(a)) },
      }
      const was = JSON.stringify(res.body)
      await onResponse(res)
      if (delay) await sleep(delay)
      record.response = { statusCode: res.statusCode, headers: res.headers, body: res.body }
      const { 'content-length': _l, 'content-encoding': _c, 'transfer-encoding': _t, ...headers } = res.headers
      await route.fulfill({ status: res.statusCode, headers, body: JSON.stringify(res.body) === was ? raw : typeof res.body === 'string' ? res.body : JSON.stringify(res.body) })
    } catch (error) {
      record.error = error as Error
      if (!/closed|already handled|Test ended/i.test(String((error as Error).message))) r.errors.push(`cy.intercept(${String(url)}): ${(error as Error).stack}`)
    } finally {
      if (!passing) finish()
    }
  })
}

const named = (alias: string) => run().interceptions.filter((i) => i.alias === alias)

async function waitFor(alias: string, options: Options) {
  const name = alias.replace(/^@/, '')
  const end = Date.now() + (options.timeout ?? 15_000)
  for (;;) {
    failOnPageError()
    const next = named(name).find((i) => !i.seen)
    if (next) {
      next.seen = true
      await Promise.race([next.done, sleep(options.timeout ?? 30_000).then(() => { throw new Error(`cy.wait('${alias}'): the request was made, and no response came`) })])
      return next
    }
    if (Date.now() > end) throw new Error(`cy.wait('${alias}'): no request ever came`)
    await sleep(20)
  }
}

// --- Stubs ------------------------------------------------------------------

function stub(target?: any, method?: string, original = false) {
  const args: unknown[][] = []
  let answer: Callback = () => undefined
  const before = target && original ? target[method!] : undefined
  const fn: any = function (this: unknown, ...a: unknown[]) {
    args.push(a)
    return before ? before(...a) : answer.apply(this, a)
  }
  const put = () => { if (target) target[method!] = fn }
  Object.defineProperties(fn, {
    args: { get: () => args }, callCount: { get: () => args.length }, called: { get: () => args.length > 0 }, calledOnce: { get: () => args.length === 1 },
    firstCall: { get: () => (args[0] ? { args: args[0] } : null) }, lastCall: { get: () => (args.length ? { args: args[args.length - 1] } : null) },
  })
  Object.assign(fn, {
    getCall: (i: number) => (args[i] ? { args: args[i] } : null),
    getCalls: () => args.map((a) => ({ args: a })),
    as: (name: string) => { run().aliases.set(name, () => value(fn)); return fn },
    returns: (v: any) => { const there = run().remote ? run().remote!.link(v) : v; answer = () => there; return fn },
    resolves: (v?: any) => { answer = () => v; fn.promised = true; put(); return fn },
    callsFake: (f: Callback) => { answer = f; return fn },
  })
  put()
  return fn
}

// --- cy ---------------------------------------------------------------------

const fixture = (name: string) => {
  const file = resolve('cypress/fixtures', name)
  return name.endsWith('.json') ? JSON.parse(readFileSync(file, 'utf8')) : readFileSync(file, 'utf8')
}

const outside = new Map<string, Subject>()
const sessions = new Map<string, any>()

/** Signed out of everything, on a blank page, as cy.session leaves it. */
async function reset() {
  await saved()
  const { page, context: browser } = run()
  await browser.clearCookies()
  if (page.url() !== 'about:blank') {
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }).catch(() => {})
    await page.goto('about:blank')
  }
}

/**
 * Signs in without loading /login: @supabase/ssr writes the session cookies
 * here exactly as it does in the browser, and they are given to the browser.
 */
async function signIn(email: string, password: string) {
  await reset()
  const jar = new Map<string, string>()
  const client = createServerClient(SUPABASE_URL, process.env.NUXT_PUBLIC_SUPABASE_KEY!, {
    cookies: {
      getAll: () => [...jar].map(([name, v]) => ({ name, value: v })),
      setAll: (all) => { for (const { name, value: v } of all) if (v) jar.set(name, v); else jar.delete(name) },
    },
  })
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`cy.login(${email}) failed: ${error.message}`)
  if (![...jar.keys()].some((name) => name.includes('auth-token'))) throw new Error(`cy.login(${email}) left no session cookie`)
  await run().context.addCookies([...jar].map(([name, v]) => ({ name, value: encodeURIComponent(v), url: BASE_URL, sameSite: 'Lax' as const, expires: Math.floor(Date.now() / 1000) + 30 * 86400 })))
}

const onPage = (items: Item[], timeout?: number) => {
  const chain = new Chain()
  chain.run(async () => ({ items: run().scope.length ? [...run().scope] : [{ op: 'root' }] }))
  for (const item of items) chain.look({ page: item }, timeout)
  return chain
}

const cookieList = () => run().context.cookies()

const commands: Record<string, Callback> = {
  get(target: string, options: Options = {}) {
    if (!target.startsWith('@')) return onPage([{ op: 'get', args: [target] }], options.timeout)
    const [name, which] = target.slice(1).split('.')
    const chain = new Chain()
    chain.run(async () => {
      const alias = current?.aliases.get(name!)?.() ?? outside.get(name!)
      if (alias) return alias
      const list = () => named(name!)
      return { get: () => (which === 'all' ? list() : which === undefined || which === 'last' ? (list().at(-1) ?? null) : (list()[Number(which)] ?? null)) }
    })
    // Alias or not is known only once it runs.
    return chain
  },
  contains(...args: any[]) {
    const [rest, options] = splitOptions(args)
    const [selector, text] = rest.length > 1 ? rest : [null, rest[0]]
    return onPage([{ op: 'contains', args: [selector, looseCase(text, options)] }], options.timeout)
  },
  focused: (options: Options = {}) => onPage([{ op: 'focused', args: [] }], options.timeout),
  root: () => {
    const chain = new Chain()
    chain.run(async () => ({ items: run().scope.length ? [...run().scope] : [{ op: 'root' }, { op: 'get', args: ['html'] }] }))
    return chain
  },
  visit: (url: any, options?: Options) => start(async () => { await visit(url, options); return value(null) }),
  reload: () => start(async () => { await navigate(() => run().page.reload({ waitUntil: 'load' })); return value(null) }),
  go: (to: string | number) => start(async () => { await navigate(() => (to === 'back' || to === -1 ? run().page.goBack() : run().page.goForward())); return value(null) }),
  location: (key?: any, options: Options = {}) => from(() => {
    const u = new URL(run().page.url())
    return typeof key === 'string' ? (u as any)[key] : { href: u.href, origin: u.origin, protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash, toString: () => u.href }
  }, isOptions(key) ? key.timeout : options.timeout),
  url: (options: Options = {}) => from(() => run().page.url(), options.timeout),
  title: (options: Options = {}) => from(() => run().page.title(), options.timeout),
  hash: () => from(() => new URL(run().page.url()).hash),
  window: (options: Options = {}) => from(async () => {
    const { page } = run()
    // After cy.login() Cypress is on a page of the app, whose localStorage the
    // specs fill before the first visit. A file of the site has the same one.
    if (page.url() === 'about:blank') await page.goto(`${BASE_URL}/favicon.svg`)
    return (await run().openRemote()).ask('window')
  }, options.timeout),
  document: (options: Options = {}) => from(async () => (await run().openRemote()).ask('document'), options.timeout),
  viewport: (a: any, b: any) => start(async () => { await run().page.setViewportSize({ width: a, height: b }); return value(null) }),
  wait: (what: any, options: Options = {}) => start(async () => {
    if (typeof what === 'number') { await sleep(what); return }
    if (Array.isArray(what)) { const all = []; for (const alias of what) all.push(await waitFor(alias, options)); return value(all) }
    return value(await waitFor(what, options))
  }),
  task: (name: string, arg?: unknown) => start(async () => {
    const task = tasks[name]
    if (!task) throw new Error(`cy.task('${name}') is not a task`)
    await saved()
    const result = await task(asJson(arg))
    if (result === undefined) throw new Error(`cy.task('${name}') returned undefined; return null instead`)
    return value(asJson(result))
  }),
  request: (...args: any[]) => start(async () => {
    const options = isOptions(args[0]) ? args[0] : /^[A-Z]+$/.test(args[0]) ? { method: args[0], url: args[1], body: args[2] } : { url: args[0], body: args[1] }
    return value(await request(options))
  }),
  wrap: (v: any) => start(async () => {
    if (isRemote(v)) return subjectOf(v)
    if (v instanceof Chain) return v.subject
    return value(v && typeof v.then === 'function' ? await v : v)
  }),
  then: (fn: Callback) => new Chain().then(fn),
  within: undefined as any,
  log: () => start(async () => value(null)),
  screenshot: () => start(async () => value(null)),
  intercept: (...args: any[]) => {
    const chain = new Chain()
    chain.intercept = {}
    return chain.run(async () => { await intercept(chain.intercept!, args); return value(null) })
  },
  stub: (target?: any, method?: string) => stub(target, method),
  spy: (target?: any, method?: string) => stub(target, method, true),
  clock: (now: number) => start(async () => { await run().page.clock.setFixedTime(now); return value(null) }),
  fixture: (name: string) => start(async () => value(fixture(name))),
  writeFile: (file: string, contents: unknown) =>
    start(async () => {
      writeFileSync(resolve(file), typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2))
      return value(contents)
    }),
  readFile: (file: string, ...rest: any[]) => {
    const [[encoding], options] = splitOptions(rest)
    return from(() => {
      const text = readFileSync(resolve(file), (encoding as BufferEncoding) ?? 'utf8')
      return file.endsWith('.json') && !encoding ? JSON.parse(text) : text
    }, options.timeout)
  },
  scrollTo: (...args: any[]) => start(async () => { await run().page.evaluate(([x, y]) => { const to = typeof x === 'number' ? { left: x, top: y } : { top: /bottom/.test(x) ? document.documentElement.scrollHeight : 0 }; window.scrollTo({ ...to, behavior: 'instant' as ScrollBehavior }) }, args) }),
  session: (id: unknown, setup: Callback, options: { validate?: Callback } = {}) => start(async () => {
    const key = JSON.stringify(id)
    const r = run()
    await reset()
    const saved = sessions.get(key)
    if (saved) {
      await r.context.addCookies(saved.cookies)
      const local = saved.origins.find((o: any) => o.origin === new URL(BASE_URL).origin)?.localStorage ?? []
      if (local.length) {
        await r.page.goto(new URL('/robots.txt', BASE_URL).href)
        await r.page.evaluate((all) => { for (const { name, value: v } of all) localStorage.setItem(name, v) }, local)
        await r.page.goto('about:blank')
      }
    } else {
      await runCallback(setup, [])
      if (options.validate) await runCallback(options.validate, [])
      sessions.set(key, await r.context.storageState())
      await r.page.goto('about:blank')
    }
    return value(null)
  }),
  getCookies: () => from(cookieList),
  getAllCookies: () => from(cookieList),
  getCookie: (name: string) => from(async () => (await cookieList()).find((c) => c.name === name) ?? null),
  setCookie: (name: string, v: string) => start(async () => { await run().context.addCookies([{ name, value: v, url: BASE_URL }]) }),
  clearCookie: (name: string) => start(async () => { await run().context.clearCookies({ name }) }),
  clearCookies: () => start(async () => { await run().context.clearCookies(); return value(null) }),
  clearAllCookies: () => start(async () => { await run().context.clearCookies(); return value(null) }),
  clearLocalStorage: () => start(async () => { await run().page.evaluate(() => localStorage.clear()).catch(() => {}); return value(null) }),
  clearAllLocalStorage: () => start(async () => { await run().page.evaluate(() => localStorage.clear()).catch(() => {}); return value(null) }),
  clearAllSessionStorage: () => start(async () => { await run().page.evaluate(() => sessionStorage.clear()).catch(() => {}); return value(null) }),
}
delete commands.within

/** What the spec files know as `Cypress`. */
export const Cypress: any = {
  env: (name: string) => process.env[`CYPRESS_${name}`],
  config: (name: string) => (({ baseUrl: BASE_URL, viewportWidth: 1440, viewportHeight: 900, defaultCommandTimeout: TIMEOUT }) as any)[name],
  on: () => {},
  Buffer,
  Promise,
  $: (selector: string) => run().remote!.evaluate('__cy.$')(selector),
  _: {
    isEqual: (a: unknown, b: unknown) => { try { chai.expect(a).to.deep.equal(b); return true } catch { return false } },
    times: (n: number, fn: (i: number) => unknown) => Array.from({ length: n }, (_, i) => fn(i)),
    random: (a: number, b?: number) => { const [lo, hi] = b === undefined ? [0, a] : [a, b]; return lo + Math.floor(Math.random() * (hi - lo + 1)) },
  },
  automation: async (_name: string, { command, params }: any) => (await run().session()).send(command, params),
  Commands: {
    // A command of our own runs its commands before what follows it.
    add: (name: string, fn: Callback) => { commands[name] = (...args: unknown[]) => start(async () => (await runCallback(fn, args)).subject) },
    // Only cy.visit is, for the booking page's language: visit() above.
    overwrite: () => {},
  },
}

export const cy = commands

/** Names a spec uses as if it ran in the page, which in Cypress it did. */
export const pageGlobals = {
  Node: { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINS: 8, DOCUMENT_POSITION_CONTAINED_BY: 16 },
  getComputedStyle: (...args: unknown[]) => run().remote!.evaluate('window').getComputedStyle(...args),
}

export async function loadCommands() {
  await import('../../../cypress/support/commands')
  commands.login = (email: string, password: string) => start(async () => { await signIn(email, password); return value(null) })
}
