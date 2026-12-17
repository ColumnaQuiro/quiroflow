import { beforeEach, describe, expect, it, vi } from 'vitest'

// Hoisted by vitest above the imports: publicApi.ts imports it at load time.
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))

const fileLead = vi.fn()
vi.mock('../../server/utils/leadIngest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/utils/leadIngest')>()),
  accountHasGrowth: async () => true,
  fileLead: (...args: unknown[]) => fileLead(...args),
}))

vi.stubGlobal('useRuntimeConfig', () => ({ metaGraphBaseUrl: 'https://graph.example.test' }))
// The form's name is looked up after the age check; a lead that gets that
// far is fine without it.
vi.stubGlobal('$fetch', async () => {
  throw new Error('offline')
})

const { ingestMetaLead, predatesConnection } = await import('../../server/utils/metaLeadAds')

/** Answers every read the ingest makes with a token / a country, and every write with nothing. */
function fakeSupabase() {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    update: () => chain,
    maybeSingle: async () => ({ data: { access_token: 'page-token', default_phone_country: 'ES' } }),
    then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
  }
  return { from: () => chain }
}

const page = {
  account_id: '00000000-0000-0000-0000-000000000001',
  page_id: '1000000000000000',
  form_submission_is_consent: true,
  connected_at: '2026-12-12T17:58:29.890905+00:00',
}

function metaLead(createdTime: string) {
  return {
    id: '3000000000000003',
    created_time: createdTime,
    form_id: '2000000000000002',
    field_data: [
      { name: 'full_name', values: ['Laura Ejemplo'] },
      { name: 'phone_number', values: ['600 111 222'] },
    ],
  }
}

describe('predatesConnection', () => {
  it('is true for a submission made before the Page was connected', () => {
    expect(predatesConnection('2026-12-05T18:15:03+0000', page.connected_at)).toBe(true)
  })

  it('is false for a submission made after it', () => {
    expect(predatesConnection('2026-12-17T06:36:24+0000', page.connected_at)).toBe(false)
  })

  it('files the lead when either date is missing or unreadable', () => {
    expect(predatesConnection(undefined, page.connected_at)).toBe(false)
    expect(predatesConnection('2026-12-05T18:15:03+0000', undefined)).toBe(false)
    expect(predatesConnection('not a date', page.connected_at)).toBe(false)
  })
})

describe('ingestMetaLead and submissions older than the connection', () => {
  beforeEach(() => {
    fileLead.mockReset()
    fileLead.mockResolvedValue({ id: 'lead-1', reference: 'LEAD-2026-0001', deduplicated: false })
  })

  // What the webhook delivered on 17 Dec 2026: a week-old submission, filed
  // as new, with the welcome WhatsApp sent to someone who asked days before.
  it('skips a lead Meta delivers from before the Page was connected', async () => {
    const outcome = await ingestMetaLead(fakeSupabase(), page, '3000000000000003', 'https://app.example.test', metaLead('2026-12-05T18:15:03+0000'))
    expect(outcome.kind).toBe('skipped')
    expect(fileLead).not.toHaveBeenCalled()
  })

  it('files a lead submitted after the Page was connected', async () => {
    const outcome = await ingestMetaLead(fakeSupabase(), page, '3000000000000003', 'https://app.example.test', metaLead('2026-12-17T06:36:24+0000'))
    expect(outcome.kind).toBe('filed')
    expect(fileLead).toHaveBeenCalledOnce()
  })
})
