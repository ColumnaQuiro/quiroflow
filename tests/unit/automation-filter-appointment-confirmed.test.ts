import { describe, it, expect } from 'vitest'
import { ruleFiltersMatch, type DraftAppointment } from '../../server/utils/evaluateAutomationFilters'
import { FILTERS, FILTER_KEYS, defaultFilterValue, filtersInUse } from '../../utils/automationCatalog'
import { atomFromLegacy, legacyFromAtom, ruleColumnsForAtom } from '../../utils/automationTrigger'
import { legacyFiltersToRules } from '../../utils/audienceRules'

// "El paciente ha confirmado la cita": a "see you in an hour" WhatsApp that
// only goes to someone who said they are coming, the way a clinic coming from
// another system had it. It reads appointments.confirmation_status, which a
// Yes to any message, the app, or a paid deposit sets to 'confirmed'.

const PATIENT = '00000000-0000-4000-8000-000000000004'
const APPT = '00000000-0000-4000-8000-000000000010'

/** A database holding one appointment with this confirmation_status. */
function dbWith(confirmation_status: string | null) {
  return {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        neq: () => q,
        is: () => q,
        gt: () => q,
        in: () => q,
        maybeSingle: async () => ({
          data: table === 'appointments' ? { id: APPT, status: 'booked', source: 'staff', clinic_id: null, starts_at: new Date(Date.now() + 3_600_000).toISOString(), confirmation_status, confirmation_answered_at: null, reminder_sent_at: null } : null,
        }),
        then: (resolve: (v: unknown) => void) => resolve({ count: 0, data: [] }),
      }
      return q
    },
  }
}

describe('appointment_confirmed', () => {
  it('matches only a confirmed appointment', async () => {
    expect(await ruleFiltersMatch(dbWith('confirmed'), PATIENT, { appointment_confirmed: true }, APPT)).toBe(true)
    expect(await ruleFiltersMatch(dbWith('pending'), PATIENT, { appointment_confirmed: true }, APPT)).toBe(false)
    expect(await ruleFiltersMatch(dbWith(null), PATIENT, { appointment_confirmed: true }, APPT)).toBe(false)
    // Asking to change it is an answer, not a yes.
    expect(await ruleFiltersMatch(dbWith('reschedule_requested'), PATIENT, { appointment_confirmed: true }, APPT)).toBe(false)
  })

  it('is about the appointment: without one, or before it is booked, nothing matches', async () => {
    expect(await ruleFiltersMatch(dbWith('confirmed'), PATIENT, { appointment_confirmed: true })).toBe(false)
    const draft: DraftAppointment = { appointment_type_id: null, practitioner_id: null, clinic_id: null, starts_at: new Date().toISOString(), status: 'booked', source: 'staff' }
    expect(await ruleFiltersMatch(dbWith(null), PATIENT, { appointment_confirmed: true }, undefined, draft)).toBe(false)
  })

  it('leaves rules without it alone', async () => {
    expect(await ruleFiltersMatch(dbWith(null), PATIENT, { appointment_statuses: ['booked'] }, APPT)).toBe(true)
  })

  it('is offered, shown and removed like the other appointment filters', () => {
    expect(FILTERS.find((f) => f.key === 'appointment_confirmed')?.appointment).toBe(true)
    expect(defaultFilterValue('appointment_confirmed')).toEqual({ appointment_confirmed: true })
    expect(filtersInUse({ appointment_confirmed: true })).toEqual(['appointment_confirmed'])
    expect(filtersInUse({ appointment_confirmed: false })).toEqual([])
    expect(FILTER_KEYS.appointment_confirmed).toEqual(['appointment_confirmed'])
  })

  it('is not turned into a patient condition, which would lose it', () => {
    expect(legacyFiltersToRules({ appointment_confirmed: true }).unconverted).toContain('appointment_confirmed')
  })

  it('is never saved as an old trigger, which would send it to every visit', () => {
    const hourBefore = atomFromLegacy('appointment.hours_before', { hours_before: 1 }).trigger
    expect(legacyFromAtom(hourBefore, { appointment_statuses: ['booked'] })?.trigger_event).toBe('appointment.hours_before')
    expect(legacyFromAtom(hourBefore, { appointment_statuses: ['booked'], appointment_confirmed: true })).toBeNull()
    const cols = ruleColumnsForAtom(hourBefore, { appointment_statuses: ['booked'], appointment_confirmed: true })
    expect(cols.trigger_event).toBe('atom')
    expect(cols.filters).toEqual({ appointment_statuses: ['booked'], appointment_confirmed: true })
  })
})
