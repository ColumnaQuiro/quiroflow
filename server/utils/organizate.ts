// Reading a clinic's records out of Organízate (organizate.biz), the PHP
// practice manager some clinics move to QuiroFlow from. It has no API, and its
// reports name patients without saying which patient, so this reads the pages a
// logged-in member of staff sees, the way Quirocitas is read
// (server/utils/quirocitas.ts).
//
// Two things differ from Quirocitas:
//
//   * Every clinic is on the same site, so the login is three things: the
//     centre code, a username and a password.
//   * The site counts requests. Past its limit every page, for that clinic,
//     is an error page saying "límite de peticiones alcanzado" -- with the
//     clinic's own staff behind the same limit. So requests go one at a time
//     with a pause between them, and that page stops the read for a while
//     (OrganizateLimitError) instead of being asked again at once, or worse,
//     read as a patient with nothing in it.
//
// What it will and will not do, because many of those pages write: it opens
// pages that show something (GET) and submits only the forms that filter a
// report or load a month of a patient's history. Never Guardar, "+", a
// pencil, "Pasar a facturación", an appointment's status, or a print link.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'

export const ORGANIZATE_URL = 'https://www.organizate.biz'

export interface OrganizateLogin { centre: string; username: string; password: string }

export class OrganizateError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message) }
}

/** The site is refusing every page for a while because it was asked for too many. */
export class OrganizateLimitError extends OrganizateError {
  constructor() { super('Organízate is asking to wait: too many requests.', 429) }
}

/** Milliseconds between the end of one request and the start of the next. */
const PAUSE_MS = 1000

export const organizateIsLimitPage = (html: string) => /l[ií]mite\s+de\s+peticiones/i.test(html)
/** Signed out, any page comes back as the login form, with a 200 and no redirect. */
export const organizateIsLoginPage = (html: string) => /<input\b[^>]*\bname=["']cod_centro["']/i.test(html) && /<input\b[^>]*\bname=["']pass["']/i.test(html)

/** The login form's own hidden fields, among them the token the server rendered into it. */
export function organizateHiddenFields(html: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [tag] of html.matchAll(/<input\b[^>]*>/gi)) {
    if (!/\btype=["']hidden["']/i.test(tag)) continue
    const name = tag.match(/\bname=["']([^"']+)["']/i)?.[1]
    if (name && !(name in out)) out[name] = tag.match(/\bvalue=["']([^"']*)["']/i)?.[1] ?? ''
  }
  return out
}

type Form = [string, string][] | Record<string, string>

export class OrganizateClient {
  private cookie = ''
  private last = 0
  constructor(
    private readonly login: OrganizateLogin,
    private readonly store?: { load(): Promise<string | null>; save(cookie: string): Promise<void> },
    private readonly pauseMs = PAUSE_MS,
  ) {}

  private absorb(res: Response) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const pair = c.split(';')[0]!
      const name = pair.split('=')[0]
      this.cookie = [...this.cookie.split('; ').filter((p) => p && !p.startsWith(`${name}=`)), pair].join('; ')
    }
  }

  private async raw(query: string, form?: Form): Promise<string> {
    return (await this.request(query, form)).html
  }

  private async request(query: string, form?: Form): Promise<{ html: string; bytes: Buffer; type: string }> {
    let url = `${ORGANIZATE_URL}/index.php${query ? `?${query}` : ''}`
    let body = form ? new URLSearchParams(form as Record<string, string>) : undefined
    for (let hops = 0, attempt = 1; hops < 6;) {
      const wait = this.last + this.pauseMs - Date.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      let res: Response
      let html = ''
      let bytes: Buffer
      let type = ''
      try {
        res = await fetch(url, {
          method: body ? 'POST' : 'GET',
          body,
          headers: { cookie: this.cookie, 'user-agent': 'QuiroFlow import' },
          redirect: 'manual',
          signal: AbortSignal.timeout(20_000),
        })
        bytes = Buffer.from(await res.arrayBuffer())
        type = (res.headers.get('content-type') ?? '').toLowerCase()
        if (!type.startsWith('application/pdf')) html = new TextDecoder(/charset=["']?iso-8859-1/.test(type) ? 'latin1' : 'utf-8').decode(bytes)
      } catch (e) {
        if (attempt++ < 3) continue
        throw new OrganizateError(`Organízate did not answer (${(e as Error).message})`)
      } finally {
        this.last = Date.now()
      }
      this.absorb(res)
      if (res.status === 429 || organizateIsLimitPage(html)) throw new OrganizateLimitError()
      if (res.status >= 300 && res.status < 400) {
        const next = new URL(res.headers.get('location') ?? '', url)
        // The session goes nowhere but Organízate.
        if (next.origin !== ORGANIZATE_URL) throw new OrganizateError('Organízate sent the import to another site.')
        url = next.href
        body = undefined
        hops++
        continue
      }
      if (res.status >= 500 && attempt++ < 3) continue
      if (res.status >= 400) throw new OrganizateError(`Organízate answered ${res.status}.`, 502)
      return { html, bytes, type }
    }
    throw new OrganizateError('Organízate redirected too many times.')
  }

  async signIn() {
    this.cookie = ''
    const page = await this.raw('opcion=login')
    const answer = await this.raw('', {
      ...organizateHiddenFields(page),
      cod_centro: this.login.centre,
      user: this.login.username,
      pass: this.login.password,
    })
    // A good login opens the app; a bad one shows the form again. The answer
    // can also be a page that only moves the browser on, so a page of the app
    // is asked for before believing it.
    if (organizateIsLoginPage(answer) || organizateIsLoginPage(await this.raw('opcion=pacientes&ini=1'))) {
      throw new OrganizateError('Organízate did not accept that centre code, username and password.', 400)
    }
    await this.store?.save(this.cookie)
  }

  /** A page of the app, signing in once if the session is missing or ran out. */
  async page(query: string, form?: Form): Promise<string> {
    if (!this.cookie) this.cookie = (await this.store?.load()) ?? ''
    if (!this.cookie) await this.signIn()
    const html = await this.raw(query, form)
    if (!organizateIsLoginPage(html)) return html
    await this.signIn()
    const again = await this.raw(query, form)
    if (organizateIsLoginPage(again)) throw new OrganizateError('Organízate keeps asking to sign in again.', 401)
    return again
  }

  /** A document of a patient's, as Organízate hands it out. Null when it answers with a page instead. */
  async pdf(query: string): Promise<Buffer | null> {
    if (!this.cookie) this.cookie = (await this.store?.load()) ?? ''
    if (!this.cookie) await this.signIn()
    let answer = await this.request(query)
    if (organizateIsLoginPage(answer.html)) { await this.signIn(); answer = await this.request(query) }
    return answer.bytes.subarray(0, 5).toString('latin1') === '%PDF-' ? answer.bytes : null
  }
}

type Admin = SupabaseClient<Database>

export async function organizateSavedConnection(admin: Admin, accountId: string): Promise<OrganizateLogin | null> {
  const [centre, username, password] = await Promise.all([
    getAccountSecret(admin, accountId, 'organizate_centre'),
    getAccountSecret(admin, accountId, 'organizate_username'),
    getAccountSecret(admin, accountId, 'organizate_password'),
  ])
  return centre && username && password ? { centre, username, password } : null
}

export function organizateClientFor(admin: Admin, accountId: string, login: OrganizateLogin) {
  return new OrganizateClient(login, {
    load: () => getAccountSecret(admin, accountId, 'organizate_session'),
    save: (cookie) => setAccountSecret(admin, accountId, 'organizate_session', cookie),
  })
}
