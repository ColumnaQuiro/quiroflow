import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CAPI_MAX_AGE_MS, capiEvent, capiReadFrom, nameParts, normalEmail, normalPhone, parseCapiState } from '../../utils/metaConversions'

const sha = (v: string) => createHash('sha256').update(v).digest('hex')

const lead = {
  id: 'lead-1',
  full_name: 'Ana María López',
  email: ' Ana@Example.com ',
  phone: '+34 622 21 09 99',
  external_id: '1234567890123456',
  external_source: 'facebook',
}

describe('what Meta is told about a lead', () => {
  it('a lead ad lead: hashed contact details and the raw lead id, as a CRM event', () => {
    const e = capiEvent(lead, 'new', '2026-12-01T10:00:00Z', sha)!
    expect(e.event_name).toBe('Lead')
    expect(e.event_time).toBe(Date.UTC(2026, 11, 1, 10) / 1000)
    expect(e.action_source).toBe('system_generated')
    expect(e.custom_data).toEqual({ event_source: 'crm', lead_event_source: 'QuiroFlow' })
    expect(e.user_data.em).toEqual([sha('ana@example.com')])
    expect(e.user_data.ph).toEqual([sha('34622210999')])
    expect(e.user_data.fn).toEqual([sha('ana')])
    expect(e.user_data.ln).toEqual([sha('maría lópez')])
    expect(e.user_data.lead_id).toBe('1234567890123456')
  })

  it('each stage has its own name and its own event id, so a resend is a duplicate', () => {
    expect(capiEvent(lead, 'booked', '2026-12-01T10:00:00Z', sha)!.event_name).toBe('Schedule')
    expect(capiEvent(lead, 'showed', '2026-12-01T10:00:00Z', sha)!.event_name).toBe('Showed')
    expect(capiEvent(lead, 'converted', '2026-12-01T10:00:00Z', sha)!.event_name).toBe('Converted')
    expect(capiEvent(lead, 'booked', '2026-12-01T10:00:00Z', sha)!.event_id).toBe('lead-1:booked')
  })

  it('a lost lead is not reported, nor one with nothing to match on', () => {
    expect(capiEvent(lead, 'lost', '2026-12-01T10:00:00Z', sha)).toBeNull()
    expect(capiEvent({ id: 'x', full_name: null, email: null, phone: null, external_id: null, external_source: null }, 'new', '2026-12-01T10:00:00Z', sha)).toBeNull()
  })

  it('only a Facebook lead carries a lead id', () => {
    expect(capiEvent({ ...lead, external_source: 'web' }, 'new', '2026-12-01T10:00:00Z', sha)!.user_data.lead_id).toBeUndefined()
  })
})

describe('normalising before hashing', () => {
  it('phones: digits with the country code, Spanish by default', () => {
    expect(normalPhone('622 21 09 99')).toBe('34622210999')
    expect(normalPhone('0034622210999')).toBe('34622210999')
    expect(normalPhone('+44 7700 900123')).toBe('447700900123')
    expect(normalPhone('')).toBeNull()
  })
  it('emails and names', () => {
    expect(normalEmail('not an email')).toBeNull()
    expect(nameParts('Pau')).toEqual({ fn: 'pau', ln: null })
  })
})

describe('where the sender carries on from', () => {
  const now = new Date('2026-12-10T12:00:00Z')
  it('starts from now when nothing was saved, never from the beginning', () => {
    expect(parseCapiState(null, now).cursor).toBe(now.toISOString())
    expect(parseCapiState('{"cursor":"nope"}', now).cursor).toBe(now.toISOString())
  })
  it('skips what Meta would no longer accept', () => {
    expect(capiReadFrom({ cursor: '2026-11-01T00:00:00Z' }, now)).toBe(new Date(now.getTime() - CAPI_MAX_AGE_MS).toISOString())
    expect(capiReadFrom({ cursor: '2026-12-10T11:45:00.000Z' }, now)).toBe('2026-12-10T11:45:00.000Z')
  })
})
