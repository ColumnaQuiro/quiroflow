import { describe, it, expect } from 'vitest'
import { ruleFiltersMatch, type DraftAppointment } from '../../server/utils/evaluateAutomationFilters'

// The line under "Enviar confirmación" names the "Reserva una cita"
// automations a visit would start BEFORE it is booked
// (server/api/automations/booked-preview.post.ts), by asking the same filters
// the real send asks with the visit passed as a draft. These pin that the
// draft stands in for the appointment row: the filters about the visit are
// answered from it, and nothing reads an appointment that does not exist yet.

const TYPE_FIRST = '00000000-0000-4000-8000-000000000001'
const TYPE_FOLLOW_UP = '00000000-0000-4000-8000-000000000002'
const PRACT = '00000000-0000-4000-8000-000000000003'
const OTHER_PRACT = '00000000-0000-4000-8000-000000000005'
const PATIENT = '00000000-0000-4000-8000-000000000004'

const draft = (over: Partial<DraftAppointment> = {}): DraftAppointment => ({
  appointment_type_id: TYPE_FIRST,
  practitioner_id: PRACT,
  clinic_id: null,
  starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  status: 'booked',
  source: 'staff',
  ...over,
})

/** A database with no appointments in it: every count is 0, and reading one by id is a mistake. */
function emptyDb() {
  return {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: (col: string) => {
          if (table === 'appointments' && col === 'id') throw new Error('read an appointment by id')
          return q
        },
        neq: () => q,
        is: () => q,
        gt: () => q,
        in: () => q,
        maybeSingle: async () => ({ data: null }),
        then: (resolve: (v: unknown) => void) => resolve({ count: 0, data: [] }),
      }
      return q
    },
  }
}

describe('a draft visit answers the filters about the visit', () => {
  it('matches on its type and practitioner', async () => {
    const db = emptyDb()
    expect(await ruleFiltersMatch(db, PATIENT, { appointment_type_ids: [TYPE_FIRST] }, undefined, draft())).toBe(true)
    expect(await ruleFiltersMatch(db, PATIENT, { appointment_type_ids: [TYPE_FOLLOW_UP] }, undefined, draft())).toBe(false)
    expect(await ruleFiltersMatch(db, PATIENT, { practitioner_ids: [PRACT] }, undefined, draft())).toBe(true)
    expect(await ruleFiltersMatch(db, PATIENT, { practitioner_ids: [OTHER_PRACT] }, undefined, draft())).toBe(false)
  })

  it('without a draft or an appointment, a filter about the visit still matches nothing', async () => {
    expect(await ruleFiltersMatch(emptyDb(), PATIENT, { appointment_type_ids: [TYPE_FIRST] })).toBe(false)
  })

  it('reads how it is being booked from the draft: by the desk, booked', async () => {
    const db = emptyDb()
    expect(await ruleFiltersMatch(db, PATIENT, { appointment_sources: ['staff'] }, undefined, draft())).toBe(true)
    expect(await ruleFiltersMatch(db, PATIENT, { appointment_sources: ['online'] }, undefined, draft())).toBe(false)
    expect(await ruleFiltersMatch(db, PATIENT, { appointment_statuses: ['booked'] }, undefined, draft())).toBe(true)
  })

  it('has had no reminder to answer', async () => {
    expect(await ruleFiltersMatch(emptyDb(), PATIENT, { reminder_unanswered: true }, undefined, draft())).toBe(true)
  })

  it('counts as their future visit, as it will be when the real send asks', async () => {
    const db = emptyDb()
    expect(await ruleFiltersMatch(db, PATIENT, { has_future_appointment: true }, undefined, draft())).toBe(true)
    expect(await ruleFiltersMatch(db, PATIENT, { has_future_appointment: false }, undefined, draft())).toBe(false)
  })

  it('is not one of their prior visits', async () => {
    expect(await ruleFiltersMatch(emptyDb(), PATIENT, { no_prior_appointments: true }, undefined, draft())).toBe(true)
  })
})
