// A stand-in for Google (consent screen, token endpoint and Google Ads API)
// for the Google Ads connection. The server is pointed here by
// NUXT_GOOGLE_API_BASE_URL, which puts each Google host in the path:
// /googleads.googleapis.com/v26/… . The port is fixed because Nuxt reads the
// address once, at startup.
import { createServer, type Server } from 'node:http'

const PORT = 9149
const SCOPE = 'https://www.googleapis.com/auth/adwords'

interface StubState {
  /** What customers:listAccessibleCustomers answers. */
  accessible: string[]
  /** What each of those answers for customer_client. */
  clients: Record<string, { id: string; descriptiveName?: string; currencyCode?: string; manager?: boolean; status?: string }[]>
  /** A month's figures by account. */
  month: Record<string, { costMicros: string; conversions: number; currencyCode: string }>
  /** Declines on the consent screen. */
  decline: boolean
  /** Answers every Ads call with this GoogleAdsFailure code. */
  refuseWith: string | null
}

const blank = (): StubState => ({ accessible: [], clients: {}, month: {}, decline: false, refuseWith: null })
let server: Server | null = null
let state = blank()
let calls: { path: string; login: string | null; query: string | null }[] = []

async function start(patch: Partial<StubState> = {}) {
  await stop()
  state = { ...blank(), ...patch }
  calls = []
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://stub')
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/accounts.google.com/o/oauth2/v2/auth') {
        const back = new URL(url.searchParams.get('redirect_uri')!)
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        if (state.decline) back.searchParams.set('error', 'access_denied')
        else back.searchParams.set('code', 'stub-code')
        res.writeHead(302, { location: back.toString() })
        return res.end()
      }
      if (url.pathname === '/oauth2.googleapis.com/token') {
        const form = new URLSearchParams(raw)
        if (form.get('grant_type') === 'authorization_code') return send(200, { access_token: 'stub-access', refresh_token: 'STUB-ADS-REFRESH', scope: SCOPE })
        return form.get('refresh_token') === 'STUB-ADS-REFRESH' ? send(200, { access_token: 'stub-access' }) : send(400, { error: 'invalid_grant', error_description: 'Token has been revoked.' })
      }
      const ads = url.pathname.match(/^\/googleads\.googleapis\.com\/v\d+\/(.+)$/)
      if (!ads) return send(404, { error: { message: `stub has no route for ${url.pathname}` } })
      const query = raw ? (JSON.parse(raw).query as string) : null
      calls.push({ path: ads[1]!, login: (req.headers['login-customer-id'] as string) ?? null, query })
      if (state.refuseWith) {
        return send(403, { error: { code: 403, message: 'The caller does not have permission', details: [{ errors: [{ errorCode: { authorizationError: state.refuseWith }, message: 'Refused by the stub.' }] }] } })
      }
      if (ads[1] === 'customers:listAccessibleCustomers') return send(200, { resourceNames: state.accessible.map((id) => `customers/${id}`) })
      const id = ads[1]!.match(/^customers\/(\d+)\/googleAds:search$/)?.[1]
      if (!id || !query) return send(404, { error: { message: `stub has no route for ${url.pathname}` } })
      if (query.includes('FROM customer_client')) return send(200, { results: (state.clients[id] ?? []).map((customerClient) => ({ customerClient })) })
      if (query.includes('metrics.cost_micros')) {
        const m = state.month[id]
        return send(200, m ? { results: [{ customer: { currencyCode: m.currencyCode }, metrics: { costMicros: m.costMicros, conversions: m.conversions } }] } : {})
      }
      return send(200, { results: [{ customer: { id } }] })
    })
  })
  await new Promise<void>((resolve) => server!.listen(PORT, '127.0.0.1', () => resolve()))
  return { ok: true }
}

async function stop() {
  const s = server
  server = null
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()))
  return { ok: true }
}

export const googleAdsTasks = {
  'gads:start': start,
  'gads:stop': stop,
  'gads:update': async (patch: Partial<StubState>) => {
    state = { ...state, ...patch }
    return { ok: true }
  },
  'gads:calls': async () => calls,
}
