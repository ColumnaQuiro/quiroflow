import { describe, it, expect, vi } from 'vitest'

vi.mock('#supabase/server', () => ({ serverSupabaseClient: vi.fn(), serverSupabaseServiceRole: vi.fn(), serverSupabaseUser: vi.fn() }))

const { sanitizeRule } = await import('../../server/utils/automationRules')

// "Everyone" is chosen on purpose and stored as such, and never beside
// something that narrows the send: the engine reads what narrows it.

const ID = '00000000-0000-4000-8000-000000000001'
const segment = (extra: Record<string, unknown>) =>
  sanitizeRule({ name: 'x', trigger: { subject: 'group', moment: 'scheduled', timing: null, options: {} }, is_marketing: true, segment: { schedule: { kind: 'once' }, filters: {}, ...extra } }).segment

describe('a group send to everyone', () => {
  it('is kept when nothing narrows it', () => {
    expect(segment({ everyone: true, rules: null })?.everyone).toBe(true)
  })

  it('is dropped beside chosen patients, a list, filters or conditions', () => {
    expect(segment({ everyone: true, patient_ids: [ID] })?.everyone).toBeUndefined()
    expect(segment({ everyone: true, audience: { kind: 'list', id: ID } })?.everyone).toBeUndefined()
    expect(segment({ everyone: true, filters: { min_visits: 3 } })?.everyone).toBeUndefined()
    expect(segment({ everyone: true, rules: { all: [{ field: 'has_email', op: 'yes' }], any_of: [], never: [] } })?.everyone).toBeUndefined()
  })

  it('is not assumed from an empty audience', () => {
    expect(segment({})?.everyone).toBeUndefined()
  })
})
