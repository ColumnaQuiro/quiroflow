import { describe, it, expect } from 'vitest'
import { oneOffDaysNote, practitionerDays } from '../../utils/receptionistClinic'

// What the review of 4 Dec 2026 found, in code: a practitioner opened on a
// Friday he never works was booked that Friday, and the receptionist then told
// the patient twice that he does not work Fridays -- the prompt listed only
// his week, not the one-off day (shift_days).

const matteo = { mon: [['09:30', '11:30'], ['15:00', '20:00']], tue: [['15:00', '20:00']], wed: [['09:00', '14:00']], thu: [['15:00', '20:00']], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
const marion = { mon: [['15:00', '20:00']], tue: [['09:30', '14:00']], wed: [['15:00', '20:00']], thu: [['14:00', '19:00']], fri: [['09:30', '14:00']], sat: [], sun: [] } as Record<string, [string, string][]>
const worksOn = (hours: Record<string, [string, string][]>) => (key: string) => (hours[key] ?? []).length > 0

describe('One-off days in the days each chiropractor sees patients', () => {
  it('lists a day opened outside the week, with its hours', () => {
    expect(oneOffDaysNote([{ day: '2026-12-11', ranges: [['15:00', '20:00']] }], worksOn(matteo))).toBe('; also Friday 11 December (15:00-20:00)')
  })

  it('lists a usual day taken off', () => {
    expect(oneOffDaysNote([{ day: '2026-12-15', ranges: [] }], worksOn(matteo))).toBe('; not on Tuesday 15 December')
  })

  it('says nothing for a one-off day that only changes the hours of a usual day', () => {
    expect(oneOffDaysNote([{ day: '2026-12-14', ranges: [['10:00', '12:00']] }], worksOn(matteo))).toBe('')
  })

  it('puts the extra Friday on his line in the prompt', () => {
    const lines = practitionerDays({
      clinicHours: null,
      practitioners: [
        { fullName: 'Matteo Ledda', hours: matteo, oneOffDays: [{ day: '2026-12-11', ranges: [['15:00', '20:00']] }] },
        { fullName: 'Marion Lefèvre', hours: marion },
      ],
    })!
    expect(lines[0]).toBe('Matteo: Monday, Tuesday, Wednesday and Thursday; also Friday 11 December (15:00-20:00)')
    expect(lines[1]).toBe('Marion: Monday, Tuesday, Wednesday, Thursday and Friday')
  })
})
