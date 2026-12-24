// Reading a clinic's records out of Quirocitas, the PHP practice manager some
// clinics move to QuiroFlow from. It has no API, and its own CSV export
// carries only demographics: the clinical history, appointments, bonos,
// payments, invoices and attached files are reachable only through the pages
// a logged-in member of staff sees. So this reads those pages, the way a
// browser would, and parses them.
//
// What it will and will not do, because some of those pages write:
//
//   * GET pages that only show something: buscar.php (the patient list),
//     historial.php, factura.php for an invoice that already has a number,
//     a patient's photo and attached files.
//   * POST buscar.php with operacio=editar, which renders a patient's record
//     by patient id, and tecnicascita.ajax.php, which returns the segments
//     adjusted at one visit. Both read.
//   * Walk diario.php (the cash ledger) month by month by submitting the
//     page's own form exactly as a click on ◄ does -- every field with the
//     value the server just rendered, never Aceptar, never Facturar.
//   * NEVER articulaciones.php (it records biomechanics marks), buscar.php's
//     borrar/eliminar, guardarfac.php, or factura.php for a visit with no
//     invoice number: opening that one is how an invoice gets created.
//
// The parsing is in utils/quirocitasPages.ts. scripts/quirocitas-export.mjs
// is the same reader as a command-line tool, for keeping a full offline copy.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { assertPublicUrl } from '~/server/utils/httpOutbox'
import {
  parseQuirocitasBonoTypes,
  parseQuirocitasCajaMonth,
  parseQuirocitasFicha,
  parseQuirocitasHistory,
  parseQuirocitasInvoice,
  parseQuirocitasPatientList,
  quirocitasCajaButton,
  quirocitasCajaFormBody,
  quirocitasSafeDecode,
  type QuirocitasInvoice,
} from '~/utils/quirocitasPages'

// --- the session ---------------------------------------------------------------

export interface QuirocitasLogin { baseUrl: string; username: string; password: string }

export class QuirocitasError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message) }
}

/**
 * The cash ledger answered, but not with a page this reader can take money
 * from. Asking again gets the same page, so it is not retried -- and it is
 * kept apart from every other failure because it must not cost the clinic the
 * rest of its import: the patients are read by then, and their appointments
 * do not depend on the ledger.
 */
export class QuirocitasLedgerError extends QuirocitasError {}

/** Where a walk through the cash ledger stopped: the click to make next, and the month and day it had reached. */
export interface QuirocitasLedgerCursor {
  form: [string, string][]
  /** The last month read. */
  month: string | null
  /** The day shown, when it stopped between two months on a clinic whose ◄ goes back a day. */
  day: string | null
}

/**
 * A logged-in session against one clinic's Quirocitas.
 *
 * The session cookie is kept in account_secrets so consecutive calls -- the
 * importer makes thousands -- reuse one login, and a call that finds it
 * expired logs in again once. The ledger depends on that: Quirocitas holds the
 * month being shown in the session.
 */
export class QuirocitasClient {
  private cookie = ''
  constructor(
    private readonly login: QuirocitasLogin,
    private readonly store?: { load(): Promise<string | null>; save(cookie: string): Promise<void> },
  ) {}

  private absorb(res: Response) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const pair = c.split(';')[0]!
      const name = pair.split('=')[0]
      this.cookie = [...this.cookie.split('; ').filter((p) => p && !p.startsWith(`${name}=`)), pair].join('; ')
    }
  }

  private url(path: string) {
    return /^https?:/.test(path) ? path : `${this.login.baseUrl}/${path.replace(/^\//, '')}`
  }

  private async raw(path: string, init: { form?: [string, string][] | Record<string, string>; binary?: boolean } = {}, attempt = 1): Promise<{ status: number; location: string | null; body: Buffer | string | null; contentType: string | null }> {
    try {
      // Quirocitas runs on each clinic's own domain, so it is the address that is checked.
      await assertPublicUrl(this.url(path))
      const res = await fetch(this.url(path), {
        method: init.form ? 'POST' : 'GET',
        body: init.form ? new URLSearchParams(init.form as Record<string, string>) : undefined,
        headers: { cookie: this.cookie, 'user-agent': 'QuiroFlow import' },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      })
      this.absorb(res)
      if (res.status >= 300 && res.status < 400) return { status: res.status, location: new URL(res.headers.get('location') ?? '', this.url(path)).href, body: null, contentType: null }
      if (res.status >= 500 && attempt < 3) return this.raw(path, init, attempt + 1)
      const body = res.status === 404 ? null : init.binary ? Buffer.from(await res.arrayBuffer()) : await res.text()
      return { status: res.status, location: null, body, contentType: res.headers.get('content-type') }
    } catch (e) {
      if (attempt < 3) return this.raw(path, init, attempt + 1)
      throw new QuirocitasError(`Quirocitas did not answer (${(e as Error).message})`)
    }
  }

  async signIn() {
    this.cookie = ''
    await this.raw('login.php')
    const res = await this.raw('login.php', { form: { usuario: this.login.username, passwd: this.login.password, submit: 'Aceptar' } })
    // A good login redirects into the app; a bad one renders the form again.
    const back = typeof res.body === 'string' && /name="passwd"/.test(res.body)
    if (back || /login\.php/.test(res.location ?? '')) throw new QuirocitasError('Quirocitas did not accept that username and password.', 400)
    await this.store?.save(this.cookie)
  }

  /** A page, following redirects, logging in again once if the session ran out. */
  async request(path: string, init: { form?: [string, string][] | Record<string, string>; binary?: boolean } = {}): Promise<{ body: Buffer | string | null; contentType: string | null }> {
    if (!this.cookie) this.cookie = (await this.store?.load()) ?? ''
    if (!this.cookie) await this.signIn()
    for (let relogged = false, hops = 0; hops < 5; hops++) {
      const res = await this.raw(path, init)
      if (res.location && /login\.php/.test(res.location)) {
        if (relogged) throw new QuirocitasError('Quirocitas keeps asking to sign in again.', 401)
        await this.signIn()
        relogged = true
        continue
      }
      if (res.location) { path = res.location; init = { binary: init.binary }; continue }
      if (res.status >= 400 && res.status !== 404) throw new QuirocitasError(`Quirocitas answered ${res.status} for ${path.split('?')[0]}`)
      return { body: res.body, contentType: res.contentType }
    }
    throw new QuirocitasError('Quirocitas redirected too many times.')
  }

  async page(path: string, form?: [string, string][] | Record<string, string>): Promise<string> {
    const { body } = await this.request(path, { form })
    return typeof body === 'string' ? body : ''
  }

  // --- reads ---

  async patientList() {
    const html = await this.page('buscar.php')
    const patients = parseQuirocitasPatientList(html)
    if (!patients.length) throw new QuirocitasError('Quirocitas showed no patient list. Check the address ends in /chiro and that this user can search patients.')
    return patients
  }

  /** A patient's record, clinical history and the invoices they already have. */
  async patient(id: string, name: string) {
    const fichaHtml = await this.page('buscar.php', { telefono: '', operacio: 'editar', nombre: name, idllistanoms: id, numficha: '' })
    const ficha = parseQuirocitasFicha(fichaHtml)
    if (!ficha || ficha.id !== id) throw new QuirocitasError(`Quirocitas did not show patient ${id}'s record.`)
    const history = parseQuirocitasHistory(await this.page(`historial.php?idpaci=${encodeURIComponent(id)}`))
    const invoices: (QuirocitasInvoice & { href: string })[] = []
    for (const link of ficha.invoiceLinks) {
      const inv = parseQuirocitasInvoice(await this.page(link.href))
      invoices.push({ ...inv, href: link.href, number: inv.number || link.number, citaId: link.citaId ?? inv.citaId, bonoPaymentId: link.bonoPaymentId ?? inv.bonoPaymentId })
    }
    return { ficha, history, invoices, bonoTypes: parseQuirocitasBonoTypes(fichaHtml) }
  }

  /** The segments adjusted at each visit, by cita id. Empty visits are left out. */
  async techniques(citaIds: string[], segments: string[]) {
    const out: Record<string, { left: { segment: string; technique: string }[]; right: { segment: string; technique: string }[] }> = {}
    for (const citaId of citaIds) {
      const raw = await this.page('tecnicascita.ajax.php', { idcita: citaId })
      let j: { I?: Record<string, unknown>; D?: Record<string, unknown> }
      try { j = JSON.parse(raw) } catch { continue }
      const side = (o: Record<string, unknown> | undefined) => Object.entries(o ?? {})
        .map(([i, t]) => ({ segment: segments[Number(i)] ?? `#${i}`, technique: typeof t === 'string' ? t.trim() : '' }))
        .filter((s) => s.technique)
      const left = side(j.I), right = side(j.D)
      if (left.length || right.length) out[citaId] = { left, right }
    }
    return out
  }

  /**
   * Months of the cash ledger, newest first, for every chiropractor.
   *
   * `saved` is where the previous call stopped (null starts from the current
   * month). A call returns after `months` months, or at the first page past
   * `until` -- possibly with none, part-way between two months.
   *
   * How the walk moves is the clinic's page, not one assumption. On the first
   * clinics read, ◄ under a month shows the month before. On another it goes
   * back a DAY even there: from "Mes de Noviembre" to "Lunes, 23 de
   * Noviembre", in the day view, because that page does not keep "Mes
   * entero" once something else is pressed. Read as a month, that day view
   * named none, and the whole ledger was given up on its first step back
   * ("did not show a month of the cash ledger"), with every payment and
   * invoice in it. So the walk looks at what each click brought: a month is
   * read and left with ◄; a day is left with ◄ until it is a day of the month
   * before, and that month is then asked for with "Mes entero" -- the clicks
   * a receptionist on that page makes. That is a page for every day with
   * something in it (fifteen-odd a month there) instead of one a month, which
   * is why a call can stop between two months.
   */
  async ledger(saved: QuirocitasLedgerCursor | [string, string][] | null, months: number, until = Number.POSITIVE_INFINITY) {
    const post = (body: [string, string][]) => this.page('diario.php', body)
    // A click on one of the page's buttons: the form as rendered, plus that
    // button with the value the page put on it (quirocitasCajaButton). The
    // value this reader always sent is kept for a page showing no such
    // button, which is what it sent there before.
    const click = (html: string, name: string, fallback: string, label?: RegExp): [string, string][] =>
      [...quirocitasCajaFormBody(html).filter(([k]) => k !== name), quirocitasCajaButton(html, name, label) ?? [name, fallback]]
    const wholeMonth = (html: string) => click(html, 'franja', 'Mes entero', /^mes entero$/i)

    // A walk saved by the release before this one is the bare form under its
    // last month, and its next click was always ◄.
    const cursor: QuirocitasLedgerCursor | null = Array.isArray(saved)
      ? { form: saved.some(([k]) => k === 'previo') ? saved : [...saved, ['previo', '◄']], month: null, day: null }
      : saved
    let page: string
    let pressed: 'month' | 'back'
    if (cursor) {
      page = await post(cursor.form)
      pressed = cursor.form.some(([k, v]) => k === 'franja' && /^mes entero$/i.test(v.trim())) ? 'month' : 'back'
    } else {
      // Quirocitas keeps the month being shown in the session, and the
      // session is kept between calls -- so "from the start" on a session a
      // walk has already been through is from wherever that walk stopped. A
      // read thrown back to start its ledger again picked it up at December
      // 2012, the far end of the walk before it, took the four empty months
      // from there for the whole ledger and called itself finished. A new
      // sign-in is a new session, which opens on today.
      await this.signIn()
      // "-- Todos --" is only asked for where the page offers the choice: a
      // clinic with one chiropractor has no such filter, and nothing is ever
      // submitted that the page did not render.
      const first = await this.page('diario.php')
      const everyone = parseQuirocitasCajaMonth(first).hasChiroFilter
        ? await post([...quirocitasCajaFormBody(first).filter(([k]) => k !== 'quiro'), ['quiro', '-1']])
        : first
      page = await post(wholeMonth(everyone))
      pressed = 'month'
    }
    let last = cursor?.month ?? null
    let lastDay = cursor?.day ?? null
    let daysBack = 0
    const out: ReturnType<typeof parseQuirocitasCajaMonth>[] = []
    for (;;) {
      const view = parseQuirocitasCajaMonth(page)
      // Where it was lost, so the error says which step to look at.
      const where = last ? `going back from ${last}` : 'on opening it'
      let next: [string, string][]
      if (view.month) {
        if (!view.everyChiro) throw new QuirocitasLedgerError(`The cash ledger for ${view.month} is showing only ${view.chiroShown || 'one chiropractor'}, not everyone.`)
        if (last && view.month >= last) throw new QuirocitasLedgerError(`The cash ledger showed ${view.month} ${where}, not an earlier month.`)
        // And checked, not assumed: a walk that does not begin this month is
        // not this clinic's ledger up to today, whatever it goes on to read.
        // A day either side, for the clinic's clock against this one.
        if (!cursor && !out.length) {
          const nearby = [-1, 0, 1].map((days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 7))
          if (!nearby.includes(view.month)) throw new QuirocitasLedgerError(`The cash ledger opened on ${view.month}, not on the current month.`)
        }
        out.push(view)
        last = view.month
        lastDay = null
        daysBack = 0
        next = click(page, 'previo', '◄')
        pressed = 'back'
        if (out.length >= months || Date.now() >= until) return { months: out, cursor: { form: next, month: last, day: null } satisfies QuirocitasLedgerCursor }
      } else if (view.day && pressed === 'back' && last) {
        if (lastDay && view.day >= lastDay) throw new QuirocitasLedgerError(`The cash ledger did not move back from ${lastDay} (${where}).`)
        // Thirty-one days and the one the month view was left on: past that
        // the page is not going where the walk thinks it is.
        if (++daysBack > 40) throw new QuirocitasLedgerError(`The cash ledger did not reach the month before ${last} going back a day at a time.`)
        lastDay = view.day
        const earlier = view.day.slice(0, 7) < last
        next = earlier ? wholeMonth(page) : click(page, 'previo', '◄')
        pressed = earlier ? 'month' : 'back'
        if (Date.now() >= until) return { months: out, cursor: { form: next, month: last, day: lastDay } satisfies QuirocitasLedgerCursor }
      } else {
        throw new QuirocitasLedgerError(`Quirocitas did not show a month of the cash ledger (${where}${pressed === 'month' ? ', after "Mes entero"' : ''}).`)
      }
      page = await post(next)
    }
  }

  /** A photo or attached file's bytes. Some uploads stored an accented name in another form. */
  async file(src: string) {
    const segments = src.split('/')
    const name = quirocitasSafeDecode(segments.pop()!)
    const dir = segments.map(encodeURIComponent).join('/')
    const pct = (bytes: Buffer) => [...bytes].map((b) => /[A-Za-z0-9._~-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('')
    const spellings = [encodeURIComponent(name), encodeURIComponent(name.normalize('NFD'))]
    if ([...name].every((c) => c.charCodeAt(0) < 256)) spellings.push(pct(Buffer.from(name, 'latin1')))
    for (const s of new Set(spellings)) {
      const { body, contentType } = await this.request(`${dir}/${s}`, { binary: true })
      if (body && typeof body !== 'string' && body.length) return { bytes: body, contentType }
    }
    return null
  }
}

// --- the saved connection ----------------------------------------------------------

export async function quirocitasLogin(admin: SupabaseClient<Database>, accountId: string): Promise<QuirocitasLogin | null> {
  const [baseUrl, username, password] = await Promise.all([
    getAccountSecret(admin, accountId, 'quirocitas_base_url'),
    getAccountSecret(admin, accountId, 'quirocitas_username'),
    getAccountSecret(admin, accountId, 'quirocitas_password'),
  ])
  return baseUrl && username && password ? { baseUrl, username, password } : null
}

export function quirocitasClientFor(admin: SupabaseClient<Database>, accountId: string, login: QuirocitasLogin) {
  return new QuirocitasClient(login, {
    load: () => getAccountSecret(admin, accountId, 'quirocitas_session'),
    save: (cookie) => setAccountSecret(admin, accountId, 'quirocitas_session', cookie),
  })
}

/** https://quirocitas-<clinic>.es/chiro, however it was pasted. */
export function normaliseQuirocitasUrl(input: string): string | null {
  let u: URL
  try { u = new URL(input.trim()) } catch { return null }
  if (u.protocol !== 'https:') return null
  const path = u.pathname.replace(/\/[^/]*\.php$/i, '').replace(/\/+$/, '')
  return `${u.origin}${path || '/chiro'}`
}
