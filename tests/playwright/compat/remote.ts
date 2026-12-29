// Lets a test's callback read the page while it runs, as it could in Cypress,
// where test and app share a browser: `$el[0].getBoundingClientRect().top`,
// `win.localStorage.getItem(...)`. Playwright can only do that with awaits.
//
// A second DevTools connection lives in a worker thread. The test's thread
// posts a request and sleeps until the answer is there, so a property read on
// a page object is an ordinary, synchronous read. It works the other way too:
// a function handed to the page stops it (`debugger`) while the test's own
// function runs, and its return value goes back in.
import { inspect } from 'node:util'
import { MessageChannel, Worker, receiveMessageOnPort, type MessagePort } from 'node:worker_threads'
import type { Page } from '@playwright/test'

const WORKER = `
const { parentPort } = require('node:worker_threads')
parentPort.once('message', ({ url, port, flag }) => {
  const ws = new WebSocket(url)
  const queue = []
  const out = (m) => { port.postMessage(m); Atomics.add(flag, 0, 1); Atomics.notify(flag, 0) }
  ws.onopen = () => { for (const m of queue.splice(0)) ws.send(m) }
  ws.onmessage = (e) => out(JSON.parse(e.data))
  ws.onclose = () => out({ closed: true })
  ws.onerror = () => out({ closed: true })
  port.on('message', (m) => { if (m === 'close') { ws.close(); process.exit(0) } const s = JSON.stringify(m); ws.readyState === 1 ? ws.send(s) : queue.push(s) })
})`

const REF = Symbol('remote')
interface Ref { id: string; subtype?: string; className?: string; self?: string }
type AnyFn = (...args: any[]) => any

export const isRemote = (v: unknown): boolean => (typeof v === 'object' || typeof v === 'function') && v !== null && !!(v as any)[REF]

/** Data and nothing else: no functions, page objects or class instances. */
const plain = (v: any): boolean => {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v !== 'object' || isRemote(v)) return false
  if (Array.isArray(v)) return v.every(plain)
  return Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(plain)
}

export class Remote {
  private port: MessagePort
  private worker: Worker
  private flag = new Int32Array(new SharedArrayBuffer(4))
  private seq = 0
  private waiting = new Map<number, (m: any) => void>()
  private functions = new Map<number, AnyFn>()
  private functionSeq = 0
  private debugging = false
  /** Where an error thrown by onBeforeLoad goes. */
  onError: (error: Error) => void = () => {}
  private closed = false
  private reading = false
  private epoch = 0
  private linked = new WeakMap<object, any>()

  constructor(url: string) {
    const { port1, port2 } = new MessageChannel()
    this.port = port1
    this.worker = new Worker(WORKER, { eval: true })
    this.worker.postMessage({ url, port: port2, flag: this.flag }, [port2])
    this.worker.unref()
    port1.on('message', (m) => this.receive(m))
    port1.unref()
  }

  static async open(page: Page, debugPort: number) {
    const session = await page.context().newCDPSession(page)
    const { targetInfo } = await session.send('Target.getTargetInfo')
    await session.detach()
    return new Remote(`ws://127.0.0.1:${debugPort}/devtools/page/${targetInfo.targetId}`)
  }

  close() {
    this.closed = true
    this.port.postMessage('close')
    this.port.close()
  }

  private receive(m: any) {
    if (m.closed) {
      this.closed = true
      for (const answer of this.waiting.values()) answer({ error: { message: 'the page is gone' } })
      this.waiting.clear()
    } else if (m.id) {
      this.waiting.get(m.id)?.(m)
      this.waiting.delete(m.id)
    } else if (m.method === 'Debugger.paused') this.paused()
  }

  private send(method: string, params: object): any {
    if (this.closed) throw new Error('the page is gone')
    const id = ++this.seq
    let answer: any
    this.waiting.set(id, (m) => { answer = m })
    this.port.postMessage({ id, method, params })
    const end = Date.now() + 15_000
    while (!answer) {
      const seen = Atomics.load(this.flag, 0)
      const got = receiveMessageOnPort(this.port)
      if (got) this.receive(got.message)
      else if (this.closed) throw new Error('the page is gone')
      else if (Date.now() > end) throw new Error(`the page did not answer ${method}`)
      else Atomics.wait(this.flag, 0, seen, 1000)
    }
    if (answer.error) throw new Error(answer.error.message)
    return answer.result
  }

  private sendAsync(method: string, params: object): Promise<any> {
    if (this.closed) return Promise.reject(new Error('the page is gone'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)))
      this.port.postMessage({ id, method, params })
    })
  }

  // --- Page to test -------------------------------------------------------

  /** The page has stopped inside a function made by `fn` below. */
  private paused() {
    this.epoch++
    try {
      const call = this.evaluate('window.__cyCall')
      if (call) {
        const { args, self } = call
        const fn = this.functions.get(call.id)
        try {
          const result = fn ? fn.apply(self, Array.from({ length: args.length }, (_, i) => args[i])) : undefined
          call.ret = result
        } catch (error) {
          call.err = String((error as Error)?.message ?? error)
        }
      }
    } finally {
      this.port.postMessage({ id: ++this.seq, method: 'Debugger.resume', params: {} })
    }
  }

  private enableCalls() {
    if (this.debugging) return
    this.debugging = true
    this.send('Debugger.enable', {})
  }

  /** A page function that runs `fn` here; `promised` wraps what it returns. */
  fn(fn: AnyFn, promised = false) {
    this.enableCalls()
    const id = ++this.functionSeq
    this.functions.set(id, fn)
    return this.evaluate(`(function (...args) { const c = window.__cyCall = { id: ${id}, args, self: this, ret: undefined, err: undefined }; debugger; if (c.err) throw new Error(c.err); return ${promised ? 'Promise.resolve(c.ret)' : 'c.ret'} })`)
  }

  /** Stops the next pages as they start and hands their window to `fn`, until told to stop. */
  onDocumentStart(fn: (win: any) => void) {
    this.enableCalls()
    const id = ++this.functionSeq
    this.functions.set(id, () => {
      try { fn(this.evaluate('window')) } catch (error) { this.onError(error as Error) }
    })
    this.send('Page.enable', {})
    const { identifier } = this.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (window.top === window && location.href !== 'about:blank') { const c = window.__cyCall = { id: ${id}, args: [], ret: undefined, err: undefined }; debugger; if (c.err) throw new Error('onBeforeLoad: ' + c.err) }`,
    })
    return () => { this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }) }
  }

  // --- Test to page -------------------------------------------------------

  evaluate(expression: string): any {
    return this.value(this.send('Runtime.evaluate', { expression }))
  }

  /**
   * The same, without putting this thread to sleep. Chromium holds what it is
   * asked about a page until a navigation under way is over, and with a
   * cy.intercept() in place the new page itself waits for an answer from this
   * thread: asleep, neither ever came, and the test hung for 15 s.
   */
  async ask(expression: string): Promise<any> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`the page did not answer ${expression}`)), 15_000) })
    try {
      return this.value(await Promise.race([this.sendAsync('Runtime.evaluate', { expression }), late]))
    } finally {
      clearTimeout(timer)
    }
  }

  call(fn: string, self: any, args: unknown[]): any {
    return this.value(this.send('Runtime.callFunctionOn', { functionDeclaration: fn, objectId: self[REF].id, arguments: args.map((a) => this.argument(a)) }))
  }

  private argument(v: unknown): object {
    if (v === undefined) return {}
    if (typeof v === 'number' && (Number.isNaN(v) || !Number.isFinite(v) || Object.is(v, -0))) return { unserializableValue: Object.is(v, -0) ? '-0' : String(v) }
    if (v === null || typeof v !== 'object' && typeof v !== 'function') return { value: v }
    if (isRemote(v)) return { objectId: (v as any)[REF].id }
    return { objectId: this.build(v)[REF].id }
  }

  /** A copy, in the page, of something that lives here. */
  build(v: any): any {
    if (typeof v === 'function') return this.fn(v, !!v.promised)
    const known = this.linked.get(v)
    if (known) return known
    const win = this.evaluate('window')
    if (v instanceof RegExp) return this.call('function (s, f) { return new RegExp(s, f) }', win, [v.source, v.flags])
    if (v instanceof Date) return this.call('function (t) { return new Date(t) }', win, [v.getTime()])
    if (v instanceof Event) return this.call('function (t, i) { return new Event(t, i) }', win, [v.type, { bubbles: v.bubbles, cancelable: v.cancelable }])
    if (v instanceof FormData) {
      const form = this.call('function () { return new FormData() }', win, [])
      for (const [name, item] of v.entries()) {
        if (typeof item !== 'string') throw new Error('a file in a FormData cannot be handed to the page')
        form.append(name, item)
      }
      return form
    }
    if (v instanceof Promise) throw new Error('a promise cannot be handed to the page')
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      const bytes = ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v)
      const name = v instanceof ArrayBuffer ? 'ArrayBuffer' : Buffer.isBuffer(v) ? 'Uint8Array' : v.constructor.name
      const { result } = this.send('Runtime.callFunctionOn', { objectId: win[REF].id, arguments: [{ value: bytes.toString('base64') }, { value: name }], functionDeclaration: 'function (b, n) { const u = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); return n === "ArrayBuffer" ? u.buffer : new this[n](u.buffer) }' })
      return this.proxy({ id: result.objectId, className: name }, false)
    }
    // Plain data goes over in one piece.
    if (plain(v)) return this.value(this.send('Runtime.callFunctionOn', { functionDeclaration: 'function (v) { return v }', objectId: win[REF].id, arguments: [{ value: v }] }))
    const made = this.call(Array.isArray(v) ? 'function () { return [] }' : 'function () { return {} }', win, [])
    for (const [key, item] of Object.entries(v)) made[key] = item
    return made
  }

  /** The same, and what the page then writes on it is read back here. */
  link(v: any) {
    if (v === null || typeof v !== 'object' || isRemote(v)) return v
    const made = this.build(v)
    this.linked.set(v, made)
    for (const key of Object.keys(v)) Object.defineProperty(v, key, { get: () => made[key], set: (x) => { made[key] = x }, enumerable: true, configurable: true })
    return made
  }

  private value(r: any): any {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    const o = r.result
    if (o.unserializableValue !== undefined) return o.unserializableValue === '-0' ? -0 : Number(o.unserializableValue)
    if (!o.objectId) return o.type === 'undefined' ? undefined : o.value ?? null
    if (o.subtype === 'promise') {
      return this.sendAsync('Runtime.awaitPromise', { promiseObjectId: o.objectId }).then((a) => this.value(a))
    }
    if (o.subtype === 'typedarray') {
      // Copied: pixels are read by the thousand.
      const b64 = this.value(this.send('Runtime.callFunctionOn', { objectId: o.objectId, functionDeclaration: 'function () { const u = new Uint8Array(this.buffer, this.byteOffset, this.byteLength); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s) }' }))
      const bytes = Uint8Array.from(Buffer.from(b64, 'base64'))
      return new (globalThis as any)[o.className](bytes.buffer)
    }
    return this.proxy({ id: o.objectId, subtype: o.subtype, className: o.className }, o.type === 'function')
  }

  /** Forgets what was read once the running callback returns or awaits. */
  private untilItLetsGo() {
    if (this.reading) return
    this.reading = true
    queueMicrotask(() => { this.reading = false; this.epoch++ })
  }

  private proxy(ref: Ref, callable: boolean, self?: any): any {
    const target = callable ? function () {} : {}
    // In Cypress nothing on the page changes while a callback runs, unless the
    // callback changes it; so what it has read stays read until it calls or
    // writes something, or lets go. A pixel loop asks for `img.width` each time.
    let seen = new Map<string, unknown>()
    let at = -1
    const read = (key: string) => {
      this.untilItLetsGo()
      if (at !== this.epoch) { seen = new Map(); at = this.epoch }
      if (seen.has(key)) return seen.get(key)
      const got = this.call('function (k) { return this[k] }', me, [key])
      if (typeof got === 'number' || typeof got === 'string') seen.set(key, got)
      return got
    }
    const iterate = () => {
      const all = this.call('function () { return Array.from(this) }', me, [])
      const n = all.length as number
      return Array.from({ length: n }, (_, i) => all[i])
    }
    const jquery = () => this.call('function () { return !!this.jquery }', me, []) as boolean
    const me: any = new Proxy(target, {
      get: (_t, key) => {
        if (key === REF) return ref
        if (key === Symbol.iterator) return () => iterate()[Symbol.iterator]()
        if (key === Symbol.toPrimitive) return () => this.call('function () { return String(this) }', me, [])
        if (key === inspect.custom) return () => `[page ${ref.className ?? 'object'}]`
        if (typeof key === 'symbol') return undefined
        // A query of the Supabase client is awaited like a promise.
        if (key === 'then') {
          if (callable || ref.subtype || /^(Window|global)$/.test(ref.className ?? '')) return undefined
          try {
            if (this.call('function () { return typeof this.then }', me, []) !== 'function') return undefined
          } catch { return undefined }
          return (...on: any[]) => Promise.resolve(this.call('function () { return new Promise((yes, no) => this.then(yes, no)) }', me, [])).then(...on)
        }
        if (key === 'toJSON') return () => JSON.parse(this.call('function () { return JSON.stringify(this) ?? "null" }', me, []))
        // Array methods with a function of ours run here, over the items.
        if (['map', 'filter', 'some', 'every', 'find', 'findIndex', 'forEach', 'reduce', 'flatMap', 'sort'].includes(key) && ref.subtype === 'array') return (...args: any[]) => (iterate() as any)[key](...args)
        if (key === 'forEach' && ref.subtype !== 'array') return (fn: AnyFn) => iterate().forEach((x, i) => fn(x, i))
        if (['each', 'map', 'filter'].includes(key) && !callable && jquery()) {
          return (fn: any) => {
            if (typeof fn !== 'function') return this.call(`function (a) { return this.${key}(a) }`, me, [fn])
            const items = iterate()
            if (key === 'each') { items.every((x, i) => fn.call(x, i, x) !== false); return me }
            if (key === 'map') { const got = items.map((x, i) => fn.call(x, i, x)).filter((x) => x !== null && x !== undefined); return Object.assign(got, { get: (i?: number) => (i === undefined ? [...got] : got[i]), toArray: () => [...got] }) }
            const kept = items.map((x, i) => !!fn.call(x, i, x))
            return this.call('function (k) { return this.filter((i) => k[i]) }', me, [kept])
          }
        }
        const got = read(key)
        if (typeof got === 'function' && isRemote(got)) return this.proxy(got[REF], true, me)
        return got
      },
      set: (_t, key, v) => {
        this.epoch++
        this.call('function (k, v) { this[k] = v }', me, [key as string, v])
        return true
      },
      has: (_t, key) => typeof key === 'string' && this.call('function (k) { return k in this }', me, [key]),
      defineProperty: (_t, key, d) => {
        // It would stop the page at every read for as long as the page lives,
        // the ones made while it is being left included. Now and then an event
        // never reached its listener, or the test hung for 15 s.
        if (d.get || d.set) throw new Error(`Object.defineProperty(…, '${String(key)}'): give the page a value, not a getter, which would stop it at every read`)
        this.call('function (k, d) { Object.defineProperty(this, k, d) }', me, [key as string, d])
        return true
      },
      deleteProperty: (_t, key) => { this.call('function (k) { delete this[k] }', me, [key as string]); return true },
      apply: (_t, _self, args) => { this.epoch++; return this.call('function (self, ...args) { return this.apply(self, args) }', me, [self, ...args]) },
      construct: (_t, args) => this.call('function (...args) { return new this(...args) }', me, args),
      ...(callable ? {} : {
        ownKeys: () => JSON.parse(this.call('function () { return JSON.stringify(Object.keys(this)) }', me, [])),
        getOwnPropertyDescriptor: (_t: unknown, key: string | symbol) => (typeof key === 'string' && this.call('function (k) { return Object.prototype.hasOwnProperty.call(this, k) }', me, [key]) ? { value: read(key), enumerable: true, configurable: true, writable: true } : undefined),
      }),
      getPrototypeOf: () => (ref.subtype === 'array' ? Array.prototype : Object.prototype),
    })
    return me
  }
}
