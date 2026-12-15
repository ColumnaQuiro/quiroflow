import { describe, it, expect } from 'vitest'
import { usualAppointmentTypeId, type VisitForUsualType } from '../../utils/usualAppointmentType'

// A clinic that charges some patients less does it with a type per price
// ("Ajuste" 65 €, "Ajuste 60"). The new-appointment panel opened every
// booking on the first type, so the desk re-picked the patient's price every
// time. It now starts on the type the patient is usually booked as.

const AJUSTE = 'ajuste'
const AJUSTE_60 = 'ajuste-60'
const FIRST = 'primera'
const ROF = 'rof'
const bookable = [AJUSTE, AJUSTE_60, FIRST, ROF]
const v = (appointment_type_id: string | null, stage: string | null = null): VisitForUsualType => ({ appointment_type_id, stage })

describe('The type a new booking starts on', () => {
  it('is the newest visit’s type', () => {
    expect(usualAppointmentTypeId([v(AJUSTE_60), v(AJUSTE, 'adjustment')], bookable)).toBe(AJUSTE_60)
  })

  it('passes over a first visit and a report of findings, which happen once', () => {
    expect(usualAppointmentTypeId([v(ROF, 'report'), v(FIRST, 'first_visit')], bookable)).toBeNull()
    expect(usualAppointmentTypeId([v(ROF, 'report'), v(AJUSTE_60), v(FIRST, 'first_visit_offer')], bookable)).toBe(AJUSTE_60)
  })

  it('passes over a type that can no longer be booked, and a visit with no type', () => {
    expect(usualAppointmentTypeId([v('archived'), v(null), v(AJUSTE_60)], bookable)).toBe(AJUSTE_60)
  })

  it('is nothing for a patient with no visits, so the clinic’s default stays', () => {
    expect(usualAppointmentTypeId([], bookable)).toBeNull()
  })

  it('takes a type whose stage the clinic never set', () => {
    expect(usualAppointmentTypeId([v(AJUSTE_60, null)], bookable)).toBe(AJUSTE_60)
  })
})
