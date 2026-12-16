import { describe, expect, it } from 'vitest'
import { birthDateToCheck, patientAge } from '../../utils/patientAge'

// A patient's age from their date of birth (utils/patientAge.ts), shown in the
// banner, the patient list, the export and live beside the date input.

describe('patientAge', () => {
  it('counts whole years, the birthday itself included', () => {
    expect(patientAge('1990-09-27', '2026-09-26')).toBe(35)
    expect(patientAge('1990-09-27', '2026-09-27')).toBe(36)
    expect(patientAge('2010-01-01', '2026-10-21')).toBe(16)
  })

  it('turns someone born on 29 February a year older on 1 March', () => {
    expect(patientAge('2008-02-29', '2026-02-28')).toBe(17)
    expect(patientAge('2008-02-29', '2026-03-01')).toBe(18)
  })

  it('is null with no date, a future date or a half-typed year', () => {
    expect(patientAge(null)).toBeNull()
    expect(patientAge('')).toBeNull()
    expect(patientAge('2030-01-01', '2026-10-21')).toBeNull()
    expect(patientAge('0019-05-01', '2026-10-21')).toBeNull()
  })

  it('reads today on the local calendar, not in UTC', () => {
    // 23:30 on the 26th is the 26th, even where UTC is already the 27th.
    expect(patientAge('1990-09-27', new Date(2026, 8, 26, 23, 30))).toBe(35)
  })
})

// A wrong year reads as a baby or someone not born yet, and a record under 18
// is never claimed by the patient app -- so the form asks for a second look.
describe('birthDateToCheck', () => {
  it('flags a date after today', () => {
    expect(birthDateToCheck('2027-01-01', '2026-12-16')).toBe('future')
    expect(birthDateToCheck('2062-05-01', '2026-12-16')).toBe('future')
  })

  it('flags someone less than a year old', () => {
    expect(birthDateToCheck('2026-02-14', '2026-12-16')).toBe('baby')
    expect(birthDateToCheck('2026-12-16', '2026-12-16')).toBe('baby')
    expect(birthDateToCheck('2025-12-17', '2026-12-16')).toBe('baby')
  })

  it('says nothing from the first birthday on, or for no date or a half-typed year', () => {
    expect(birthDateToCheck('2025-12-16', '2026-12-16')).toBeNull()
    expect(birthDateToCheck('1996-02-14', '2026-12-16')).toBeNull()
    expect(birthDateToCheck(null, '2026-12-16')).toBeNull()
    expect(birthDateToCheck('', '2026-12-16')).toBeNull()
    expect(birthDateToCheck('0019-05-01', '2026-12-16')).toBeNull()
  })
})
