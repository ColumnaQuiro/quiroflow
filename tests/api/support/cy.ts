// The few Cypress commands the API tests are written with, run in Node.
//
// These tests never opened a page: they seed rows (cy.task), call the server
// (cy.request) and check what came back. In Cypress each file still paid for a
// browser. They were moved here with their bodies untouched, so what they
// check is what they always checked, and this file is what makes that
// possible: a queue with Cypress's own ordering rules and nothing else.
//
// - A command is queued when it is called and runs once the function that
//   called it has returned. Commands queued inside a `.then()` run before
//   whatever follows that `.then()`.
// - `.then()` yields what its callback returned; if it returned nothing, the
//   subject of the last command it queued; and if it queued none, the subject
//   it was given.
// - `.should()` checks once. Cypress would not have repeated the cy.task or
//   cy.request behind it either.
//
// There is no page, so cy.visit, cy.get and the like do not exist: a test that
// needs one is a Cypress spec.
import { createServerClient } from '@supabase/ssr'
import { expect } from 'vitest'
import { automationTasks } from '../../../cypress/support/tasks/automations'
import { dbTasks } from '../../../cypress/support/tasks/db'
import { gocardlessTasks } from '../../../cypress/support/tasks/gocardless'
import { googleAdsTasks } from '../../../cypress/support/tasks/googleAds'
import { oauthTasks } from '../../../cypress/support/tasks/oauth'
import { pdfTasks } from '../../../cypress/support/tasks/pdf'
import { routeTasks } from '../../../cypress/support/tasks/routes'

type Callback = (...args: any[]) => unknown

const BASE_URL = process.env.CYPRESS_baseUrl || 'http://localhost:3000'
const SUPABASE_URL = process.env.NUXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321'

// The tasks write with the service role. The repo's .env names production, so
// anything but a local stack is refused rather than seeded.
if (!['127.0.0.1', 'localhost'].includes(new URL(SUPABASE_URL).hostname)) {
  throw new Error(`The API tests only run against a local Supabase, not ${new URL(SUPABASE_URL).hostname}`)
}

const tasks: Record<string, Callback> = { ...dbTasks, ...routeTasks, ...pdfTasks, ...automationTasks, ...gocardlessTasks, ...googleAdsTasks, ...oauthTasks } as any

// --- The queue --------------------------------------------------------------

interface Command {
  chain: Chain
  run: (subject: any) => Promise<{ subject: any }>
}

let queue: Command[] = []

async function drain(commands: Command[]) {
  // Not for..of over a copy: nothing is added to a queue once it is draining,
  // because a callback's own commands go to a queue of their own.
  for (const command of commands) command.chain.subject = (await command.run(command.chain.subject)).subject
}

/**
 * Runs a function that queues commands, then the commands. The result is
 * boxed because a Chain has a `then`: returned bare from an async function it
 * would be taken for a promise.
 */
async function runCallback(fn: Callback, args: unknown[], subject?: unknown, self?: unknown): Promise<{ subject: any }> {
  const outer = queue
  const own: Command[] = []
  queue = own
  try {
    let result = fn.apply(self, args)
    if (result instanceof Promise) result = await result
    await drain(own)
    if (result instanceof Chain) return { subject: result.subject }
    if (result !== undefined) return { subject: result }
    return { subject: own.length ? own[own.length - 1]!.chain.subject : subject }
  } finally {
    queue = outer
  }
}

/** The body of a test or a hook. */
export async function runTestBody(fn: Callback, self?: unknown) {
  await runCallback(fn, [], undefined, self)
}

class Chain {
  subject: any = undefined

  add(run: Command['run']) {
    queue.push({ chain: this, run })
    return this
  }

  then(...args: any[]) {
    const fn = args[args.length - 1] as Callback
    return this.add((subject) => runCallback(fn, [subject], subject))
  }

  its(path: string | number) {
    return this.add(async (subject) => {
      let value = subject
      for (const key of String(path).split('.')) value = value?.[key]
      if (value === undefined) throw new Error(`cy.its(): '${path}' does not exist on ${JSON.stringify(subject)?.slice(0, 500)}`)
      return { subject: value }
    })
  }

  should(check: string | Callback, ...args: unknown[]) {
    return this.add(async (subject) => {
      if (typeof check === 'function') {
        check(subject)
        return { subject }
      }
      let assertion: any = expect(subject)
      const words = check.split('.')
      const last = words.pop()!
      for (const word of words) assertion = assertion[word]
      // `be.null` checks when it is read; `eq` is called.
      const final = assertion[last]
      if (final === undefined) throw new Error(`cy.should(): unknown assertion '${check}'`)
      if (typeof final === 'function') final.apply(assertion, args)
      return { subject }
    })
  }

  and(check: string | Callback, ...args: unknown[]) {
    return this.should(check, ...args)
  }
}

const start = (run: Command['run']) => new Chain().add(run)

// --- Requests ---------------------------------------------------------------

const jar = new Map<string, string>()

export const clearCookies = () => jar.clear()

function keepCookies(response: Response) {
  for (const line of response.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(';')
    const at = pair!.indexOf('=')
    const name = pair!.slice(0, at).trim()
    const value = pair!.slice(at + 1).trim()
    const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a) || (/^\s*expires=/i.test(a) && Date.parse(a.split('=')[1]!) <= Date.now()))
    if (expired) jar.delete(name)
    else jar.set(name, value)
  }
}

interface RequestOptions {
  url: string
  method?: string
  body?: any
  headers?: Record<string, string>
  form?: boolean
  encoding?: BufferEncoding
  followRedirect?: boolean
  failOnStatusCode?: boolean
}

const KNOWN_OPTIONS = ['url', 'method', 'body', 'headers', 'form', 'encoding', 'followRedirect', 'failOnStatusCode', 'timeout', 'log']

async function send(options: RequestOptions) {
  const unknown = Object.keys(options).filter((key) => !KNOWN_OPTIONS.includes(key))
  if (unknown.length) throw new Error(`cy.request(): ${unknown.join(', ')} is not supported in the API tests (tests/api/support/cy.ts)`)

  const headers = new Headers({ accept: '*/*', ...options.headers })
  let method = (options.method ?? 'GET').toUpperCase()
  let body: string | undefined
  if (options.form) {
    body = new URLSearchParams(options.body).toString()
    if (!headers.has('content-type')) headers.set('content-type', 'application/x-www-form-urlencoded')
  } else if (typeof options.body === 'string') {
    body = options.body
  } else if (options.body !== undefined && options.body !== null) {
    body = JSON.stringify(options.body)
    if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  }

  let url = new URL(options.url, BASE_URL)
  for (let hop = 0; ; hop++) {
    const ours = url.origin === new URL(BASE_URL).origin
    if (ours && jar.size) headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))
    else headers.delete('cookie')
    const response = await fetch(url, { method, headers, body, redirect: 'manual' })
    if (ours) keepCookies(response)

    const location = response.headers.get('location')
    if (options.followRedirect !== false && response.status >= 300 && response.status < 400 && location) {
      if (hop >= 20) throw new Error(`cy.request(): too many redirects from ${options.url}`)
      await response.arrayBuffer()
      url = new URL(location, url)
      if (response.status !== 307 && response.status !== 308 && method !== 'HEAD') {
        method = 'GET'
        body = undefined
        headers.delete('content-type')
      }
      continue
    }

    const text = Buffer.from(await response.arrayBuffer()).toString(options.encoding ?? 'utf8')
    let parsed: any = text
    if (!options.encoding) {
      try {
        parsed = JSON.parse(text)
      } catch {
        // Not JSON: the text is the body.
      }
    }
    if (options.failOnStatusCode !== false && response.status >= 400) {
      throw new Error(`cy.request(): ${method} ${url} answered ${response.status}: ${text.slice(0, 1000)}`)
    }
    return {
      status: response.status,
      statusText: response.statusText,
      isOkStatusCode: response.status < 400,
      headers: Object.fromEntries(response.headers),
      body: parsed,
    }
  }
}

/**
 * Signs in the way the server reads a session: @supabase/ssr writes the
 * cookies, so their name, encoding and chunking are the app's own. The name
 * is the library's default for this URL, which is also what the app falls
 * back to, being built without one.
 */
async function signIn(email: string, password: string) {
  jar.clear()
  const client = createServerClient(SUPABASE_URL, process.env.NUXT_PUBLIC_SUPABASE_KEY!, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value: decodeURIComponent(value) })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) {
          if (value) jar.set(name, encodeURIComponent(value))
          else jar.delete(name)
        }
      },
    },
  })
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`cy.login(${email}) failed: ${error.message}`)
  if (![...jar.keys()].some((name) => name.includes('auth-token'))) throw new Error(`cy.login(${email}) left no session cookie`)
}

// --- cy and Cypress ---------------------------------------------------------

// Cypress sends a task's argument and result between processes as JSON, so a
// Date arrives as a string and an undefined key not at all. The tests were
// written against that.
const asJson = (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

const cy: Record<string, Callback> = {
  task: (name: string, arg?: unknown) =>
    start(async () => {
      const task = tasks[name]
      if (!task) throw new Error(`cy.task('${name}') is not a task`)
      const result = await task(asJson(arg))
      if (result === undefined) throw new Error(`cy.task('${name}') returned undefined; return null instead`)
      return { subject: asJson(result) }
    }),
  request: (options: string | RequestOptions) => start(async () => ({ subject: await send(typeof options === 'string' ? { url: options } : options) })),
  wrap: (value: unknown) => start(async () => ({ subject: value instanceof Promise ? await value : value })),
  log: () => start(async () => ({ subject: null })),
  clearCookies: () => start(async () => ({ subject: clearCookies() ?? null })),
  clearAllCookies: () => start(async () => ({ subject: clearCookies() ?? null })),
  clearAllLocalStorage: () => start(async () => ({ subject: null })),
}

/** Enough of `Cypress` for cypress/support/commands.ts to register itself. */
const Cypress = {
  env: (name: string) => process.env[`CYPRESS_${name}`],
  on: () => {},
  Commands: {
    add: (name: string, fn: Callback) => {
      cy[name] = (...args: unknown[]) => start(() => runCallback(fn, args))
    },
    // Only cy.visit is overwritten, and there is no cy.visit here.
    overwrite: () => {},
  },
}

Object.assign(globalThis, { cy, Cypress })

// cy.seedStaffAccount and the small db shortcuts, from the same file Cypress
// loads. Its cy.login drives the login page, so that one is replaced.
await import('../../../cypress/support/commands')
cy.login = (email: string, password: string) =>
  start(async () => {
    await signIn(email, password)
    return { subject: null }
  })
