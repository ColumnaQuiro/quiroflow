import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetMindbodyTokens, mindbodyCheckConnection, mindbodyPage, mindbodyRefusal, mindbodySiteId, MindbodyError, type MindbodyConnection } from '../../server/utils/mindbody'
import { memoryMindbodyStore, mindbodyReadInto, mindbodySnapshotFrom, MINDBODY_LISTS } from '../../server/utils/mindbodyImportJob'
import { importErrorText } from '../../utils/importErrorText'

// The Mindbody API client (server/utils/mindbody.ts) and the read that walks
// a site with it (server/utils/mindbodyImportJob.ts), against a fake Mindbody.
// Every key, login and record here is invented.

const conn: MindbodyConnection = { apiKey: 'test-api-key', siteId: '-99', username: 'frontdesk', password: 'not-a-real-password' }
const en = (a: string) => a
const fromServer = (statusMessage: string) => ({ data: { statusMessage } })

type Route = (url: URL, init: RequestInit) => { status?: number; body: unknown } | undefined
let routes: Route[] = []
let calls: { url: URL; init: RequestInit }[] = []

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  forgetMindbodyTokens()
  routes = []
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input)
    calls.push({ url, init })
    if (url.pathname.endsWith('/usertoken/issue')) return json(200, { AccessToken: 'token-1', Expires: new Date(Date.now() + 86_400_000).toISOString() })
    for (const r of routes) {
      const hit = r(url, init)
      if (hit) return json(hit.status ?? 200, hit.body)
    }
    return json(404, { Error: { Message: 'Not found', Code: 'NotFound' } })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const paged = (key: string, all: unknown[]) => (url: URL) => {
  const offset = Number(url.searchParams.get('offset') ?? 0)
  const limit = Number(url.searchParams.get('limit') ?? 100)
  return { body: { PaginationResponse: { TotalResults: all.length, RequestedOffset: offset, PageSize: limit }, [key]: all.slice(offset, offset + limit) } }
}

describe('site id', () => {
  it('takes a number, the sandbox\'s -99 included', () => {
    expect(mindbodySiteId(' 123456 ')).toBe('123456')
    expect(mindbodySiteId('-99')).toBe('-99')
    expect(mindbodySiteId('Site ID: 5739')).toBe('5739')
    expect(mindbodySiteId('https://clients.mindbodyonline.com')).toBeNull()
    expect(mindbodySiteId('')).toBeNull()
  })
})

describe('refusals in words', () => {
  it('says the site is not approved yet, and the screen explains the activation link', () => {
    const e = mindbodyRefusal(403, '/client/clients', { Error: { Message: 'You do not have access to the siteId specified', Code: 'DeniedAccess' } }, '123456')
    expect(e.statusCode).toBe(400)
    expect(e.message).toContain('activation link')
    expect(importErrorText(fromServer(e.message), en, { en: 'x', es: 'x' })).toContain('owner has to open Mindbody\'s activation link')
  })

  it('says QuiroFlow is waiting for live access', () => {
    const e = mindbodyRefusal(403, '/site/sites', { Error: { Message: 'Before you can use this endpoint, MINDBODY must approve your developer account for live access.', Code: 'DeniedAccess' } }, '123456')
    expect(e.message).toMatch(/^Mindbody has not yet approved QuiroFlow for live sites/)
    expect(importErrorText(fromServer(e.message), en, { en: 'x', es: 'x' })).toContain('only its test site')
  })

  it('names a wrong staff login, and a wrong developer key as QuiroFlow\'s problem', () => {
    expect(mindbodyRefusal(403, '/usertoken/issue', { Error: { Message: 'Staff identity authentication failed.' } }, '1').message).toMatch(/^Mindbody refused the staff login/)
    expect(mindbodyRefusal(401, '/site/sites', { Error: { Message: 'Invalid API key', Code: 'DeniedAccess' } }, '1').message).toMatch(/^QuiroFlow's Mindbody developer key was refused/)
  })

  it('treats a rate limit or Mindbody failing as worth retrying, and a refusal as not', () => {
    expect(mindbodyRefusal(429, '/x', null, '1').statusCode).toBe(502)
    expect(mindbodyRefusal(503, '/x', null, '1').statusCode).toBe(502)
    expect(mindbodyRefusal(400, '/x', { Error: { Message: 'Bad thing' } }, '1')).toMatchObject({ statusCode: 400, message: 'Mindbody answered 400: Bad thing' })
  })
})

describe('requests', () => {
  it('sends the developer key, the site and the staff token, and pages with limit and offset', async () => {
    routes.push((url) => (url.pathname.endsWith('/client/clients') ? paged('Clients', Array.from({ length: 450 }, (_, i) => ({ Id: String(i) })))(url) : undefined))
    const first = await mindbodyPage<{ Id: string }>(conn, '/client/clients', 'Clients', 0)
    const last = await mindbodyPage<{ Id: string }>(conn, '/client/clients', 'Clients', 400)
    expect(first).toMatchObject({ total: 450 })
    expect(first.rows).toHaveLength(200)
    expect(last.rows).toHaveLength(50)
    const get = calls.find((c) => c.url.pathname.endsWith('/client/clients'))!
    const headers = get.init.headers as Record<string, string>
    expect(headers['Api-Key']).toBe('test-api-key')
    expect(headers.SiteId).toBe('-99')
    expect(headers.Authorization).toBe('token-1')
    expect(get.url.searchParams.get('limit')).toBe('200')
    // One token for both pages.
    expect(calls.filter((c) => c.url.pathname.endsWith('/usertoken/issue'))).toHaveLength(1)
  })

  it('issues the token again once when Mindbody stops accepting it', async () => {
    let refused = false
    routes.push((url) => {
      if (!url.pathname.endsWith('/staff/staff')) return undefined
      if (!refused) { refused = true; return { status: 401, body: { Error: { Message: 'Invalid user token.' } } } }
      return { body: { PaginationResponse: { TotalResults: 0 }, StaffMembers: [] } }
    })
    await expect(mindbodyPage(conn, '/staff/staff', 'StaffMembers', 0)).resolves.toEqual({ rows: [], total: 0 })
    expect(calls.filter((c) => c.url.pathname.endsWith('/usertoken/issue'))).toHaveLength(2)
  })

  it('does not retry a refusal', async () => {
    routes.push((url) => (url.pathname.endsWith('/client/clients') ? { status: 403, body: { Error: { Message: 'You do not have access to the siteId specified' } } } : undefined))
    await expect(mindbodyPage(conn, '/client/clients', 'Clients', 0)).rejects.toBeInstanceOf(MindbodyError)
    expect(calls.filter((c) => c.url.pathname.endsWith('/client/clients'))).toHaveLength(1)
  })

  it('refuses a login that sees no clients when the connection is saved', async () => {
    routes.push((url) => (url.pathname.endsWith('/site/sites') ? { body: { Sites: [{ Id: -99, Name: 'Test site' }] } } : undefined))
    routes.push((url) => (url.pathname.endsWith('/client/clients') ? { body: { PaginationResponse: { TotalResults: 0 }, Clients: [] } } : undefined))
    await expect(mindbodyCheckConnection(conn)).rejects.toThrow(/sees no clients/)
  })

  it('refuses an answer for another site than the one saved', async () => {
    routes.push((url) => (url.pathname.endsWith('/site/sites') ? { body: { Sites: [{ Id: -99, Name: 'Test site' }] } } : undefined))
    await expect(mindbodyCheckConnection({ ...conn, siteId: '123456' })).rejects.toThrow(/^Mindbody answered for site -99, not 123456/)
  })
})

describe('reading a site', () => {
  it('walks every list into the store, asking per client only for clients coming in', async () => {
    const clients = [{ Id: '1', UniqueId: 11, FirstName: 'Ana' }, { Id: '2', UniqueId: 12, FirstName: 'Ben' }, { Id: '3', UniqueId: 13, FirstName: 'Prospect' }]
    routes.push((url) => (url.pathname.endsWith('/site/sites') ? { body: { Sites: [{ Id: -99, Name: 'Test site', TimeZone: 'America/Los_Angeles', CurrencyIsoCode: 'USD', Secret: 'dropped' }] } } : undefined))
    routes.push((url) => (url.pathname.endsWith('/site/locations') ? paged('Locations', [{ Id: 1, Name: 'Main' }])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/site/programs') ? paged('Programs', [])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/site/sessiontypes') ? paged('SessionTypes', [{ Id: 3, Name: 'Adjustment' }])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/staff/staff') ? paged('StaffMembers', [{ Id: 7, FirstName: 'Pat' }])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/sale/services') ? paged('Services', [{ Id: '1500', Name: '10 visits', Count: 10 }])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/sale/contracts') ? paged('Contracts', [{ Id: 40, Name: 'Plan', AgreementTerms: '<p>long</p>' }])(url) : undefined))
    routes.push((url) => (url.pathname.endsWith('/client/clients') ? paged('Clients', clients)(url) : undefined))
    routes.push((url) => {
      if (!url.pathname.endsWith('/appointment/staffappointments')) return undefined
      const year = url.searchParams.get('startDate')!.slice(0, 4)
      return paged('Appointments', year === '2026' ? [{ Id: 1, ClientId: '1', StartDateTime: '2026-06-01T09:00:00', Status: 'Completed' }] : [])(url)
    })
    routes.push((url) => {
      if (!url.pathname.endsWith('/sale/sales')) return undefined
      const year = url.searchParams.get('startSaleDateTime')!.slice(0, 4)
      return paged('Sales', year === '2025' ? [{ Id: 9, ClientId: '2', SaleDateTime: '2025-06-01T09:00:00Z', PurchasedItems: [{ Id: 1500, TotalAmount: 400, Extra: 'x' }], Payments: [{ Id: 1, Amount: 400, Type: 'Cash' }] }] : [])(url)
    })
    routes.push((url) => (url.pathname.endsWith('/class/classes') ? { body: { PaginationResponse: { TotalResults: 1 }, Classes: [] } } : undefined))
    routes.push((url) => {
      if (!url.pathname.endsWith('/client/clientvisits')) return undefined
      const id = url.searchParams.get('clientId')
      return paged('Visits', id === '1' ? [{ Id: 70, ClassId: 11, ClientId: '1', StartDateTime: '2026-02-01T08:00:00' }, { Id: 71, ClassId: 0, AppointmentId: 1, ClientId: '1', StartDateTime: '2026-06-01T09:00:00' }] : [])(url)
    })
    routes.push((url) => {
      if (!url.pathname.endsWith('/client/clientcompleteinfo')) return undefined
      return { body: { Client: {}, ClientServices: [{ Id: 900, ProductId: 1500, Count: 10, Remaining: 4, Program: { big: true } }], ClientContracts: [{ Id: 80, ContractName: 'Plan', ContractText: '<p>long</p>' }] } }
    })

    const store = memoryMindbodyStore()
    const now = new Date('2026-12-15T12:00:00Z')
    let progress = {}
    let done = false
    for (let i = 0; i < 10 && !done; i++) {
      ({ progress, done } = await mindbodyReadInto(conn, store, 'patients', progress, Date.now() + 60_000, () => {}, now))
    }
    expect(done).toBe(true)
    const s = await mindbodySnapshotFrom(store, { readAt: now.toISOString(), siteId: '-99', pass: (progress as { pass: string }).pass }, MINDBODY_LISTS)
    expect(s.site).toEqual({ Id: -99, Name: 'Test site', TimeZone: 'America/Los_Angeles', CurrencyIsoCode: 'USD' })
    expect(s.clients).toHaveLength(3)
    // Inactive clients are asked for too: Mindbody leaves them out otherwise.
    expect(calls.find((c) => c.url.pathname.endsWith('/client/clients'))!.url.searchParams.get('includeInactive')).toBe('true')
    expect(s.appointments).toHaveLength(1)
    expect(s.sales).toHaveLength(1)
    expect(s.sales[0]!.PurchasedItems![0]).toEqual({ Id: 1500, TotalAmount: 400 })
    expect(s.contracts[0]).toEqual({ Id: 40, Name: 'Plan' })
    // Only class visits, and only for the two clients who booked or bought.
    expect(s.visits.map((v) => v.Id)).toEqual([70])
    const visitCalls = calls.filter((c) => c.url.pathname.endsWith('/client/clientvisits')).map((c) => c.url.searchParams.get('clientId')).sort()
    expect(visitCalls).toEqual(['1', '2'])
    // Packages and contracts, trimmed, for the clients with something recent.
    expect(s.clientInfo.map((c) => c.Id).sort()).toEqual(['1', '2'])
    expect(s.clientInfo[0]!.services[0]).toEqual({ Id: 900, ProductId: 1500, Count: 10, Remaining: 4 })
    expect(s.clientInfo[0]!.contracts[0]).toEqual({ Id: 80, ContractName: 'Plan' })
    // The appointment walk went back three empty years past the last year with any, and no further.
    const years = calls.filter((c) => c.url.pathname.endsWith('/appointment/staffappointments')).map((c) => c.url.searchParams.get('startDate')!.slice(0, 4))
    expect(years).toEqual(['2028', '2027', '2026', '2025', '2024', '2023'])
  })
})
